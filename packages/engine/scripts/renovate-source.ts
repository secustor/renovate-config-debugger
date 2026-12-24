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

const programs = new Map<string, ESTree.Program>();

function programAt(path: string): ESTree.Program {
  const known = programs.get(path);
  if (known) {
    return known;
  }
  const { program, errors } = parseSync(path, readFileSync(join(DIST, path), "utf8"));
  if (errors.length > 0) {
    throw shapeError(path, `cannot parse it (${errors[0]?.message})`);
  }
  programs.set(path, program);
  return program;
}

function nameOf(node: Node | null | undefined): string | undefined {
  return node?.type === "Identifier" ? node.name : undefined;
}

function scriptsIn(directory: string): string[] {
  return readdirSync(join(DIST, directory), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => join(directory, file.replaceAll("\\", "/")));
}

/** The managers or datasources whose own code uses the identifier `name`. */
export function modulesUsing(kind: "manager" | "datasource", name: string): string[] {
  const root = `modules/${kind}`;
  const found = readdirSync(join(DIST, root), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((directory) =>
      scriptsIn(`${root}/${directory}`).some((path) =>
        descendants(programAt(path)).some((node) => nameOf(node) === name),
      ),
    );
  if (found.length === 0) {
    throw shapeError(root, `nothing uses \`${name}\``);
  }
  return found.toSorted();
}
