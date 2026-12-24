import { stripTypeScriptTypes } from "node:module";

const ENTRY = "export async function run(";

/** The tool wants `export const meta` first and a script body that returns its
 *  result; a module can only export a function, so the call is added here. */
export function toWorkflowScript(source: string): string {
  if (!source.startsWith("export const meta = {") || !source.includes(ENTRY)) {
    throw new Error("a workflow starts with `export const meta` and exports `run`");
  }
  if (/^import\b/m.test(source)) {
    throw new Error("a workflow cannot import: the Workflow tool runs a single file");
  }
  const script = stripTypeScriptTypes(source).replace(ENTRY, "async function run(");
  return `${script}\nreturn await run(args);\n`;
}
