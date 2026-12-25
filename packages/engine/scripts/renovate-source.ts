/**
 * Reads facts that Renovate exports nowhere from the source of its installed package, with a
 * parser. Every reader throws when the source has another shape, so no list gets shorter unnoticed.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path/posix";
import { type ESTree, parseSync } from "vite";

const DIST = join(
  dirname(
    createRequire(import.meta.url)
      .resolve("renovate/package.json")
      .replaceAll("\\", "/"),
  ),
  "dist",
);

type Node = ESTree.Node;
type FunctionNode = ESTree.Function;

interface Module {
  program: ESTree.Program;
  /** Local name to the file and the exported name it comes from. */
  imports: Map<string, { path: string; name: string }>;
  functions: Map<string, FunctionNode>;
}

function shapeError(path: string, what: string): Error {
  return new Error(
    `renovate/dist/${path}: ${what}. Renovate's source changed shape, so ` +
      "packages/engine/scripts/renovate-source.ts needs an update",
  );
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value;
}

/** `node` and everything below it, in source order. */
function descendants(node: Node): Node[] {
  const children = Object.values(node).flatMap((value: unknown) =>
    Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : [],
  );
  return [node, ...children.flatMap(descendants)];
}

const parsed = new Map<string, Module>();

function parseModule(path: string): Module {
  const { program, errors } = parseSync(path, readFileSync(join(DIST, path), "utf8"));
  if (errors.length > 0) {
    throw shapeError(path, `cannot parse it (${errors[0]?.message})`);
  }
  const module: Module = { program, imports: new Map(), functions: new Map() };
  for (const node of program.body) {
    if (node.type === "FunctionDeclaration" && node.id) {
      module.functions.set(node.id.name, node);
    }
    if (node.type === "ImportDeclaration" && node.source.value.startsWith(".")) {
      const from = join(dirname(path), node.source.value);
      for (const specifier of node.specifiers) {
        if (specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier") {
          module.imports.set(specifier.local.name, { path: from, name: specifier.imported.name });
        }
      }
    }
  }
  return module;
}

function moduleAt(path: string): Module {
  const module = parsed.get(path) ?? parseModule(path);
  parsed.set(path, module);
  return module;
}

function functionAt(path: string, name: string): FunctionNode {
  const found = moduleAt(path).functions.get(name);
  if (!found) {
    throw shapeError(path, `no function \`${name}\``);
  }
  return found;
}

function text(node: Node | null | undefined): string | undefined {
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined;
}

function texts(path: string, what: string, nodes: readonly (Node | null | undefined)[]): string[] {
  const values = nodes.flatMap((node) => text(node) ?? []);
  if (values.length === 0 || values.length !== nodes.length) {
    throw shapeError(path, `${what}: not a list of plain strings`);
  }
  return values;
}

function nameOf(node: Node | null | undefined): string | undefined {
  return node?.type === "Identifier" ? node.name : undefined;
}

/** The two names of `object.name`. */
function memberOf(node: Node): { object: string; property: string } | undefined {
  if (node.type !== "MemberExpression" || node.computed) {
    return undefined;
  }
  const object = nameOf(node.object);
  const property = nameOf(node.property);
  return object === undefined || property === undefined ? undefined : { object, property };
}

/** The value a variable of the function starts with. */
function variableIn(path: string, fn: FunctionNode, name: string): ESTree.Expression {
  for (const node of descendants(fn)) {
    if (node.type === "VariableDeclarator" && nameOf(node.id) === name && node.init) {
      return node.init;
    }
  }
  throw shapeError(path, `no variable \`${name}\``);
}

function callsOf(node: Node, callee: string): ESTree.CallExpression[] {
  return descendants(node).filter(
    (child): child is ESTree.CallExpression =>
      child.type === "CallExpression" && nameOf(child.callee) === callee,
  );
}

const FLATTEN = "workers/repository/updates/flatten.js";

/** The options `applyManagerScopedOptions` copies back from the manager's config. */
export function managerScopedOptions(): string[] {
  const { body } = functionAt(FLATTEN, "applyManagerScopedOptions");
  const names = (body?.body ?? []).map((statement) => {
    const assignment = statement.type === "ExpressionStatement" ? statement.expression : undefined;
    const [left, right] =
      assignment?.type === "AssignmentExpression"
        ? [memberOf(assignment.left), memberOf(assignment.right)]
        : [];
    if (left?.object !== "updateConfig" || right?.object !== "managerConfig") {
      throw shapeError(FLATTEN, "`applyManagerScopedOptions` does more than copy options");
    }
    return left.property;
  });
  if (names.length === 0) {
    throw shapeError(FLATTEN, "`applyManagerScopedOptions` copies nothing");
  }
  return names;
}

/** The update-type blocks `flattenUpdates` removes after it merged one of them. */
export function updateTypeBlocks(): string[] {
  const list = variableIn(FLATTEN, functionAt(FLATTEN, "flattenUpdates"), "updateTypes");
  return texts(FLATTEN, "`updateTypes`", list.type === "ArrayExpression" ? list.elements : []);
}

const LOOKUP = "workers/repository/process/lookup/";
const DATASOURCE_COMMON = "modules/datasource/common.js";
/** Functions of other files that also read options to choose a version. */
const FOLLOWED: ReadonlySet<string> = new Set(["applyDatasourceFilters", "getRangeStrategy"]);
/** Calls that return their first argument with more merged into it. */
const PASS_THROUGH: ReadonlySet<string> = new Set(["mergeChildConfig", "applyPackageRules"]);

type Phase = "early" | "late";

/** Whether the expression is the config, or a copy of it with more merged in. */
function isConfig(node: Node, aliases: ReadonlySet<string>): boolean {
  switch (node.type) {
    case "Identifier":
      return aliases.has(node.name);
    case "AwaitExpression":
      return isConfig(node.argument, aliases);
    case "ObjectExpression":
      return node.properties.some(
        (property) => property.type === "SpreadElement" && isConfig(property.argument, aliases),
      );
    case "CallExpression": {
      const [first] = node.arguments;
      const passes = PASS_THROUGH.has(nameOf(node.callee) ?? "");
      return passes && first !== undefined && isConfig(first, aliases);
    }
    default:
      return false;
  }
}

/** Collects which properties of the config a function and its callees read. */
class ConfigReads {
  readonly reads = new Map<string, Set<Phase>>();
  readonly #seen = new Set<string>();
  readonly #called = new Set<string>();

  /** The reads after `split` are late; a callee's reads have the phase of the call. */
  trace(path: string, name: string, index: number, phase: Phase, split = Infinity): void {
    const key = `${path} ${name} ${index} ${phase}`;
    if (this.#seen.has(key)) {
      return;
    }
    this.#seen.add(key);
    this.#called.add(name);
    const fn = functionAt(path, name);
    const parameter = nameOf(fn.params[index]);
    if (parameter === undefined) {
      throw shapeError(path, `parameter ${index} of \`${name}\` has no name`);
    }
    const aliases = new Set([parameter]);
    for (const node of descendants(fn)) {
      const at = node.start > split ? "late" : phase;
      if (node.type === "VariableDeclarator") {
        this.#declaration(node, aliases, at);
      } else if (node.type === "CallExpression") {
        this.#call(path, node, aliases, at);
      } else {
        const member = memberOf(node);
        this.#add(member && aliases.has(member.object) ? member.property : undefined, at);
      }
    }
  }

  #declaration({ id, init }: ESTree.VariableDeclarator, aliases: Set<string>, phase: Phase): void {
    if (!init || !isConfig(init, aliases)) {
      return;
    }
    if (id.type === "Identifier") {
      aliases.add(id.name);
    } else if (id.type === "ObjectPattern") {
      for (const property of id.properties) {
        this.#add(property.type === "Property" ? nameOf(property.key) : undefined, phase);
      }
    }
  }

  #call(path: string, node: ESTree.CallExpression, aliases: Set<string>, phase: Phase): void {
    const callee = nameOf(node.callee);
    if (callee === undefined) {
      return;
    }
    const target = moduleAt(path).imports.get(callee) ?? { path, name: callee };
    const follow =
      target.path.startsWith(LOOKUP) ||
      target.path === DATASOURCE_COMMON ||
      FOLLOWED.has(target.name);
    for (const [index, argument] of node.arguments.entries()) {
      if (follow && isConfig(argument, aliases)) {
        this.trace(target.path, target.name, index, phase);
      }
    }
  }

  #add(name: string | undefined, phase: Phase): void {
    if (name !== undefined) {
      this.reads.set(name, (this.reads.get(name) ?? new Set()).add(phase));
    }
  }

  uncalled(): string[] {
    return [...FOLLOWED].filter((name) => !this.#called.has(name));
  }
}

/** What `lookupUpdates` reads from the config, and whether before the `source-url` rules. */
export function lookupConfigReads(): ReadonlyMap<string, ReadonlySet<Phase>> {
  const path = `${LOOKUP}index.js`;
  const [rules, ...others] = callsOf(functionAt(path, "lookupUpdates"), "applyPackageRules").filter(
    (call) => text(call.arguments[1]) === "source-url",
  );
  if (!rules || others.length > 0) {
    throw shapeError(path, "`lookupUpdates` does not apply the `source-url` rules exactly once");
  }
  const config = new ConfigReads();
  config.trace(path, "lookupUpdates", 0, "early", rules.end);
  if (config.uncalled().length > 0) {
    throw shapeError(path, `the lookup no longer calls ${config.uncalled().join(", ")}`);
  }
  return config.reads;
}

/** The options that make `isReplacementRulesConfigured` true. */
export function replacementOptions(): string[] {
  const path = `${LOOKUP}utils.js`;
  const config = new ConfigReads();
  config.trace(path, "isReplacementRulesConfigured", 0, "late");
  if (config.reads.size === 0) {
    throw shapeError(path, "`isReplacementRulesConfigured` reads no option");
  }
  return [...config.reads.keys()];
}

const LOCAL_PRESETS = "config/presets/local/index.js";

/** The platforms whose `local>` presets need Renovate's platform API, and those without any. */
export function localPresetPlatforms(): { platformApi: string[]; unsupported: string[] } {
  const platformApi: string[] = [];
  const unsupported: string[] = [];
  const statement = descendants(functionAt(LOCAL_PRESETS, "getResolver")).find(
    (node) => node.type === "SwitchStatement",
  );
  let names: string[] = [];
  for (const { test, consequent } of statement?.cases ?? []) {
    names.push(...texts(LOCAL_PRESETS, "a case of `getResolver`", [test]));
    const [result] = consequent;
    if (result === undefined) {
      continue;
    }
    const value = result.type === "ReturnStatement" ? result.argument : undefined;
    if (nameOf(value) !== undefined) {
      platformApi.push(...names);
    } else if (value?.type === "Literal" && value.value === null) {
      unsupported.push(...names);
    } else if (value?.type !== "ImportExpression") {
      throw shapeError(LOCAL_PRESETS, `cannot tell what \`getResolver\` does for ${names.join()}`);
    }
    names = [];
  }
  if (platformApi.length === 0 || unsupported.length === 0) {
    throw shapeError(LOCAL_PRESETS, "`getResolver` lacks a group of platforms");
  }
  return { platformApi, unsupported };
}

const MANAGERS = "modules/manager/";

/** The files npm's `extractPackageFile` looks for next to a package.json. */
export function npmLockFiles(): string[] {
  const path = `${MANAGERS}npm/extract/index.js`;
  const table = variableIn(path, functionAt(path, "extractPackageFile"), "lockFiles");
  const properties = table.type === "ObjectExpression" ? table.properties : [];
  return texts(
    path,
    "`lockFiles`",
    properties.map((property) => (property.type === "Property" ? property.value : undefined)),
  );
}

function scriptsIn(directory: string): string[] {
  return readdirSync(join(DIST, directory), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => join(directory, file.replaceAll("\\", "/")));
}

/** The lock file of each pep621 processor that has one. */
export function pep621LockFiles(): string[] {
  const directory = `${MANAGERS}pep621/processors`;
  const names = scriptsIn(directory).flatMap((path) =>
    descendants(moduleAt(path).program).flatMap((node) => {
      if (node.type === "PropertyDefinition" && nameOf(node.key) === "lockfileName") {
        return text(node.value) ?? [];
      }
      return node.type === "CallExpression" && nameOf(node.callee) === "getSiblingFileName"
        ? (text(node.arguments[1]) ?? [])
        : [];
    }),
  );
  if (names.length === 0) {
    throw shapeError(directory, "no processor names a lock file");
  }
  return [...new Set(names)].toSorted();
}

function cargoRegistryFiles(): string[] {
  const path = `${MANAGERS}cargo/utils.js`;
  const fn = functionAt(path, "readCargoConfig");
  const loop = descendants(fn).find((node) => node.type === "ForOfStatement");
  const template = variableIn(path, fn, "path");
  const [before, after, ...rest] = template.type === "TemplateLiteral" ? template.quasis : [];
  if (loop?.right.type !== "ArrayExpression" || !before || !after || rest.length > 0) {
    throw shapeError(path, "`readCargoConfig` does not loop over file names");
  }
  return texts(path, "the loop of `readCargoConfig`", loop.right.elements).map(
    (name) => `${before.value.cooked}${name}${after.value.cooked}`,
  );
}

function searchedIn(path: string, name: string): string[] {
  const calls = callsOf(functionAt(path, name), "findLocalSiblingOrParent");
  return texts(
    path,
    `the files \`${name}\` looks for`,
    calls.map((call) => call.arguments[1]),
  );
}

function npmRegistryFiles(): string[] {
  return [
    ...searchedIn(`${MANAGERS}npm/npmrc.js`, "resolveNpmrc"),
    ...searchedIn(`${MANAGERS}npm/extract/index.js`, "extractPackageFile"),
  ].toSorted();
}

/** Upstream lists several spellings of one file name; the first stands for them. */
function nugetRegistryFiles(): string[] {
  const path = `${MANAGERS}nuget/util.js`;
  const [call] = callsOf(functionAt(path, "getConfiguredRegistries"), "findUpLocal");
  const list = call?.arguments[0];
  const names = texts(
    path,
    "the files `getConfiguredRegistries` looks for",
    list?.type === "ArrayExpression" ? list.elements : [],
  );
  const lower = names.map((name) => name.toLowerCase());
  return names.filter((name, index) => lower.indexOf(name.toLowerCase()) === index);
}

function mavenRegistryFiles(): string[] {
  const path = `${MANAGERS}maven/extract.js`;
  const names = descendants(functionAt(path, "extractAllPackageFiles")).flatMap((node) => {
    if (
      node.type !== "IfStatement" ||
      callsOf(node.consequent, "extractRegistries").length === 0 ||
      node.test.type !== "CallExpression"
    ) {
      return [];
    }
    return memberOf(node.test.callee)?.property === "endsWith" ? [node.test.arguments[0]] : [];
  });
  return texts(path, "the file names before `extractRegistries`", names);
}

/** The files these managers also read registries from, besides the package file. */
export function registryFiles(): Record<string, string[]> {
  return {
    cargo: cargoRegistryFiles(),
    maven: mavenRegistryFiles(),
    npm: npmRegistryFiles(),
    nuget: nugetRegistryFiles(),
  };
}

/** The managers or datasources whose own code uses the identifier `name`. */
export function modulesUsing(kind: "manager" | "datasource", name: string): string[] {
  const root = `modules/${kind}`;
  const found = readdirSync(join(DIST, root), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((directory) =>
      scriptsIn(`${root}/${directory}`).some((path) =>
        descendants(moduleAt(path).program).some((node) => nameOf(node) === name),
      ),
    );
  if (found.length === 0) {
    throw shapeError(root, `nothing uses \`${name}\``);
  }
  return found.toSorted();
}
