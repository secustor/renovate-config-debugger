/**
 * The names one Renovate version knows, read from its TypeScript sources without running them.
 * `renovate-names.test.ts` compares the result for the pinned version with the real modules.
 */
import { type ESTree, parseSync } from "vite";

export type NameKind =
  | "options"
  | "values"
  | "presets"
  | "managers"
  | "datasources"
  | "versionings";
export type Names = Record<NameKind, Set<string>>;

const OPTIONS = "lib/config/options/index.ts";
const PRESETS = "lib/config/presets/internal/";
const MONOREPOS = "lib/data/monorepo.json";
const REPLACEMENTS = "lib/data/replacements.json";
const apiPath = (kind: string): string => `lib/modules/${kind}/api.ts`;

/** Everything `readNames` may ask for: files, and one folder (trailing slash). */
export const SOURCE_PATHS: readonly string[] = [
  OPTIONS,
  PRESETS,
  MONOREPOS,
  REPLACEMENTS,
  apiPath("manager"),
  apiPath("datasource"),
  apiPath("versioning"),
];

type ReadSource = (path: string) => string;

interface Source {
  path: string;
  /** Import specifier per local name. */
  imports: Map<string, string>;
  variables: Map<string, ESTree.Expression>;
  /** Top-level expression statements. */
  statements: ESTree.Expression[];
}

function parseSource(path: string, read: ReadSource): Source {
  const { program, errors } = parseSync(path, read(path));
  if (errors.length > 0) {
    throw new Error(`cannot parse ${path}: ${errors[0]?.message}`);
  }
  const source: Source = { path, imports: new Map(), variables: new Map(), statements: [] };
  for (const node of program.body) {
    const statement = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    if (node.type === "ImportDeclaration") {
      for (const specifier of node.specifiers) {
        source.imports.set(specifier.local.name, node.source.value);
      }
    } else if (statement?.type === "VariableDeclaration") {
      for (const { id, init } of statement.declarations) {
        if (id.type === "Identifier" && init) {
          source.variables.set(id.name, init);
        }
      }
    } else if (statement?.type === "ExpressionStatement") {
      source.statements.push(statement.expression);
    }
  }
  return source;
}

function text(node: ESTree.Node | null | undefined): string | undefined {
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined;
}

type Property = Exclude<ESTree.ObjectPropertyKind, ESTree.SpreadElement>;

function keyOf(property: Property): string | undefined {
  return property.key.type === "Identifier" && !property.computed
    ? property.key.name
    : text(property.key);
}

function propertyOf(object: ESTree.ObjectExpression, name: string): ESTree.Expression | undefined {
  return object.properties.find(
    (property): property is Property => property.type === "Property" && keyOf(property) === name,
  )?.value as ESTree.Expression | undefined;
}

function spreadKeys(source: Source, spread: ESTree.Expression): (string | undefined)[] {
  if (spread.type === "Identifier") {
    return objectKeys(source, spread.name);
  }
  const callee = spread.type === "CallExpression" ? spread.callee : undefined;
  return callee?.type === "Identifier" && callee.name === "loadMinimumReleaseAgePresets"
    ? objectKeys(source, "minimumReleaseAgeDatasources").map(
        (name) => `minimumReleaseAge${name.charAt(0).toUpperCase()}${name.slice(1)}`,
      )
    : [undefined];
}

/** The keys of a top-level object: written in it, spread into it, or assigned to it later. */
function objectKeys(source: Source, name: string): string[] {
  const init = source.variables.get(name);
  if (init?.type === "Identifier") {
    return objectKeys(source, init.name);
  }
  if (init?.type !== "ObjectExpression") {
    throw new Error(`${source.path}: \`${name}\` is not an object literal`);
  }
  const keys = init.properties.flatMap((property) => {
    if (property.type === "SpreadElement") {
      return spreadKeys(source, property.argument);
    }
    return [keyOf(property)];
  });
  for (const statement of source.statements) {
    if (statement.type === "AssignmentExpression" && statement.left.type === "MemberExpression") {
      const { object, property } = statement.left;
      if (object.type === "Identifier" && object.name === name && property.type === "Identifier") {
        keys.push(property.name);
      }
    }
  }
  return keys.map((key) => {
    if (key === undefined) {
      throw new Error(`${source.path}: \`${name}\` has a key that is not a plain name`);
    }
    return key;
  });
}

function jsonKeys(value: unknown): string[] {
  return Object.keys(value as Record<string, unknown>).filter((key) => key !== "$schema");
}

function monorepoNames(read: ReadSource): string[] {
  const groups = JSON.parse(read(MONOREPOS)) as Record<string, unknown>;
  return jsonKeys(groups).flatMap((group) => jsonKeys(groups[group]));
}

/** The presets that `addPresets()` adds, by the `title` of each template. */
function templateTitles(source: Source): string[] {
  const templates = source.statements.flatMap((statement) =>
    statement.type === "CallExpression" ? statement.arguments : [],
  );
  return templates.flatMap((argument) => {
    const value = argument.type === "Identifier" ? source.variables.get(argument.name) : argument;
    const title = value?.type === "ObjectExpression" ? text(propertyOf(value, "title")) : undefined;
    return title === undefined ? [] : [title];
  });
}

function presetsOf(group: string, path: string, read: ReadSource): string[] {
  if (group === "monorepo") {
    return monorepoNames(read);
  }
  if (group === "abandonments") {
    // Its only preset, returned by a function.
    return ["recommended"];
  }
  const source = parseSource(path, read);
  if (group === "replacements") {
    return [...jsonKeys(JSON.parse(read(REPLACEMENTS))), ...templateTitles(source)];
  }
  const names = objectKeys(source, "presets");
  return group === "group"
    ? [...names, ...monorepoNames(read).map((name) => `${name}Monorepo`)]
    : names;
}

/** `:name` for the `default` group, as users write it. */
function presetNames(read: ReadSource): string[] {
  const index = parseSource(`${PRESETS}index.ts`, read);
  const groups = index.variables.get("groups");
  if (groups?.type !== "ObjectExpression") {
    throw new Error(`${index.path}: no \`groups\` object`);
  }
  return objectKeys(index, "groups").flatMap((group) => {
    const value = propertyOf(groups, group);
    const local = value?.type === "MemberExpression" ? value.object : value;
    const file = local?.type === "Identifier" ? index.imports.get(local.name) : undefined;
    if (!file) {
      throw new Error(`${index.path}: cannot tell which file \`${group}\` comes from`);
    }
    const prefix = group === "default" ? "" : group;
    return presetsOf(group, PRESETS + file.replace(/^\.\//, ""), read).map(
      (name) => `${prefix}:${name}`,
    );
  });
}

/** `option=value`, or `option=*` when the list is not written out in this file. */
function allowedValues(name: string, option: ESTree.ObjectExpression): string[] {
  const allowed = propertyOf(option, "allowedValues");
  if (!allowed) {
    return [`${name}=*`];
  }
  const values = allowed.type === "ArrayExpression" ? allowed.elements.map(text) : [undefined];
  return values.includes(undefined) ? [`${name}=*`] : values.map((value) => `${name}=${value}`);
}

function readOptions(read: ReadSource, names: Names): void {
  const source = parseSource(OPTIONS, read);
  const list = source.variables.get("options");
  if (list?.type !== "ArrayExpression") {
    throw new Error(`${OPTIONS}: no \`options\` array`);
  }
  for (const option of list.elements) {
    const name = option?.type === "ObjectExpression" ? text(propertyOf(option, "name")) : undefined;
    if (option?.type !== "ObjectExpression" || name === undefined) {
      throw new Error(`${OPTIONS}: an entry without a literal \`name\``);
    }
    names.options.add(name);
    for (const value of allowedValues(name, option)) {
      names.values.add(value);
    }
  }
}

/** Every implementation is imported from a folder that carries its id. */
function moduleIds(kind: string, read: ReadSource): string[] {
  const imports = [...parseSource(apiPath(kind), read).imports.values()];
  return imports.flatMap((path) => /^\.\/(.+)\/index\.ts$/.exec(path)?.[1] ?? []);
}

/** `read` returns the text of a path under {@link SOURCE_PATHS}, or throws. */
export function readNames(read: ReadSource): Names {
  const names: Names = {
    options: new Set(),
    values: new Set(),
    presets: new Set(presetNames(read)),
    managers: new Set(moduleIds("manager", read)),
    datasources: new Set(moduleIds("datasource", read)),
    versionings: new Set(moduleIds("versioning", read)),
  };
  readOptions(read, names);
  return names;
}
