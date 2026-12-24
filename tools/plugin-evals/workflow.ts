/**
 * Writes a workflow as plain JavaScript, because Claude Code's Workflow tool
 * parses scripts itself and rejects type syntax.
 *
 * Usage: `pnpm evals:workflow <suite folder> <new-cases|review>`
 * Prints the path to pass as the tool's `scriptPath`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { toWorkflowScript } from "./workflow-script.ts";

const NAMES = ["new-cases", "review"];

const [suite, name] = process.argv.slice(2);
if (!suite || !name || !NAMES.includes(name)) {
  throw new Error(`usage: pnpm evals:workflow <suite folder> <${NAMES.join("|")}>`);
}

const source = readFileSync(join(import.meta.dirname, "workflows", `${name}.ts`), "utf8");
const dir = join(resolve(suite), "work", "workflows");
const path = join(dir, `${name}.js`);
mkdirSync(dir, { recursive: true });
writeFileSync(path, toWorkflowScript(source));
process.stdout.write(`${path}\n`);
