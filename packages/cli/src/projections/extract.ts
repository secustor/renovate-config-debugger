import type { ExtractOutcome } from "@renovate-config-debugger/engine";

/** What an extraction result means for a real run, in words the row data does not carry. */

/** One manager's (or custom-manager block's) answer for the file. */
export type ExtractSection = ExtractOutcome & {
  /** Which manager this section is about; absent when none claims the file. */
  manager?: string;
  /** The manager whose result Renovate keeps for this file in place of this one. */
  supersededBy?: string;
  notes?: string[];
};

/** Lock files that make pep621 win over poetry, read off upstream's pep621 processors. */
const PEP621_LOCK_FILES = "pdm.lock, uv.lock or pixi.lock";

export function supersededNote(manager: string, by: string): string {
  return (
    `Renovate drops these ${manager} rows for this file and keeps ${by}'s. A dependency listed ` +
    `only here is not updated, and \`matchManagers: ["${manager}"]\` matches nothing in it.` +
    (manager === "pep621"
      ? ` Exception: when the repository has a ${PEP621_LOCK_FILES} for this file, pep621's ` +
        `rows win and ${by}'s are dropped. This tool does not see lock files.`
      : "")
  );
}

export function supersedingNote(manager: string, over: string): string {
  return (
    `Renovate keeps these rows and drops ${over}'s for this file` +
    (over === "pep621"
      ? `, unless the repository has a ${PEP621_LOCK_FILES} for it: then ${over}'s rows win and ` +
        `these ${manager} rows are dropped.`
      : ".")
  );
}

/** When bun or deno, which this tool cannot run, takes a package.json from npm. */
export function packageJsonTakeoverNote(takers: readonly string[]): string {
  const cases: Record<string, string> = {
    bun: "bun, when a bun.lock or bun.lockb sits next to it or in the workspace root that lists it",
    deno: "deno, when it belongs to a deno workspace or a deno.lock sits next to it",
  };
  return (
    `Another manager can take this file over from npm: ${takers.map((name) => cases[name]).join("; ")}. ` +
    'Renovate then drops these npm rows and `matchManagers: ["npm"]` matches nothing in the ' +
    "file. This tool runs neither and does not see lock files."
  );
}
