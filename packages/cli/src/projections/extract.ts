import {
  type ExtractedPackageFile,
  type ExtractOutcome,
  isManagerOffByDefault,
  listManagerNames,
  renovateVersion,
} from "@renovate-config-debugger/engine";
import { isTruthy } from "@renovate-config-debugger/engine/is";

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

/** Where each manager also looks for registries, besides the file itself. */
const REGISTRY_FILES: Readonly<Record<string, string>> = {
  cargo: ".cargo/config.toml",
  maven: "settings.xml",
  npm: ".npmrc, .yarnrc, .yarnrc.yml and pnpm-workspace.yaml",
  nuget: "NuGet.config",
};

/** Without this, "no registry" reads as "Renovate ignores the private one". */
export function noRegistryNote(file: ExtractedPackageFile): string | undefined {
  // npm's other files take registries from elsewhere: only a package.json reads those above.
  const others =
    file.manager === "npm" && !file.fileName.endsWith("package.json")
      ? undefined
      : REGISTRY_FILES[file.manager];
  const found =
    file.npmrc !== undefined ||
    file.registryUrls !== undefined ||
    file.additionalRegistryUrls !== undefined ||
    file.deps.some((dep) => (dep.registryUrls ?? []).length > 0);
  return others === undefined || found
    ? undefined
    : `No registry found in this file. ${others} can set one for Renovate too, but this tool did ` +
        "not read them.";
}

/** A manager Renovate runs only after the repository switches it on. */
export function offByDefaultNote(manager: string): string | undefined {
  return isManagerOffByDefault(manager)
    ? `${manager} is disabled by default: Renovate runs it only with ` +
        `\`{"${manager}": {"enabled": true}}\` in the config.`
    : undefined;
}

/** Facts that replace a guess about a manager this tool cannot run. */
const UNRUNNABLE_HINTS: Readonly<Record<string, string>> = {
  terraform:
    "For a module from a registry, depName is the whole `source`, its host included " +
    "(`gitlab.com/group/name/provider`), and registryUrls is `https://<host>`. Modules from git " +
    "and providers are named differently.",
};

/** What to do about a manager that claims the file, or was asked for, but cannot run here. */
export function unrunnableNotes(manager: string): string[] {
  if (manager === "regex" || manager === "jsonata" || manager.startsWith("custom.")) {
    return [
      "A custom manager runs only with its `customManagers` block, and this call has no config " +
        "to take one from.",
    ];
  }
  if (!listManagerNames().includes(manager)) {
    return [`Renovate ${renovateVersion} has no manager named "${manager}".`];
  }
  return [
    `This tool cannot run ${manager}; Renovate can. depName, packageName and registryUrls are ` +
      "unknown here, so do not write a name matcher from a guess. On a clone, this lists them: " +
      "`LOG_LEVEL=debug renovate --platform=local --dry-run=extract`. If the user runs an older " +
      `version than ${renovateVersion}, a newer release may already have fixed the problem.`,
    ...[UNRUNNABLE_HINTS[manager], offByDefaultNote(manager)].filter(isTruthy),
  ];
}
