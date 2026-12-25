import {
  type CustomExtractionReport,
  type CustomManagerInput,
  type DependencyDescriptor,
  type ExtractedDependency,
  type ExtractedPackageFile,
  type ExtractionPlan,
  type ExtractOutcome,
  findRe2Incompatibilities,
  getManagerCategories,
  isManagerOffByDefault,
  listManagerNames,
  type ManagerClaim,
  type NotRunReason,
  renovateVersion,
} from "@renovate-config-debugger/engine";
import { plural } from "@renovate-config-debugger/app/headless";
import { mavenCentral } from "@renovate-config-debugger/engine/data/datasources";
import { custom as customManagers } from "@renovate-config-debugger/engine/data/managers";
import {
  lock as lockFiles,
  registry,
} from "@renovate-config-debugger/engine/data/repository-files";
import { isNonEmptyString, isNullOrUndefined, isTruthy } from "@renovate-config-debugger/engine/is";

/** What an extraction result means for a real run, in words the row data does not carry. */

/** A row, plus the part of it the simulator takes. */
export type ReportedDep = ExtractedDependency & {
  /** Pass this to `simulate`, which rejects the row's other fields. Absent on a
   *  row with a `skipReason`: Renovate looks for no update to it. */
  dep?: DependencyDescriptor;
};

interface NotSelected {
  ok: false;
  /** The config keeps Renovate from running any manager on the file. */
  reason: "not-selected";
  matchedManagers: string[];
  message: string;
  lockFiles?: undefined;
}

type Failure = Extract<ExtractOutcome, { ok: false }> | NotSelected;
type ReportedFile = Omit<ExtractedPackageFile, "deps"> & { deps: ReportedDep[] };
type Success = { ok: true; file: ReportedFile };

/** One manager's (or custom-manager block's) answer for the file. */
export type ExtractSection = (Failure | Success) & {
  /** Which manager this section is about; absent when none claims the file. */
  manager?: string | undefined;
  /** Which block: its index in the config's `customManagers`, or the one passed in. */
  customManager?: number | "inline" | undefined;
  /** For a custom manager: what each matchString did. */
  explanation?: CustomExtractionReport;
  /** The supplied files this manager looked up. */
  supportFilesRead?: string[];
  /** The rows Renovate lists under the other files, because their version is there. */
  otherFiles?: ReportedFile[];
  /** The manager whose result Renovate keeps for this file in place of this one. */
  supersededBy?: string;
  notes?: string[];
};

/** Names both spellings, because MCP and the CLI share these notes. */
const HOW_TO_PASS = "pass it in `files` (`--file` for `rcd extract`)";

/** For supplied files that changed nothing, often because of a wrong path. */
export function unusedFilesNote(paths: readonly string[]): string {
  return (
    `No manager that ran here looked at ${paths.join(", ")}. A manager looks for a file at one ` +
    "exact path from the repository root, usually next to the package file or in a parent directory."
  );
}

/** On every answer, so that a clean extraction is not read as a working update. */
export const EXTRACTION_LIMITS =
  "This shows extraction only. It does not prove that Renovate finds a new version, or that it " +
  "can write one back to the file.";

function descriptorOf(
  file: ExtractedPackageFile,
  row: ExtractedDependency,
): DependencyDescriptor | undefined {
  if (row.skipReason) {
    return undefined;
  }
  const categories = getManagerCategories(file.manager.replace(/^custom\./, ""));
  const registryUrls = (row.registryUrls ?? []).filter(isNonEmptyString);
  const fields: Record<string, unknown> = {
    manager: file.manager,
    packageFile: file.fileName,
    depName: row.depName,
    packageName: row.packageName ?? row.depName,
    datasource: row.datasource ?? file.datasource,
    depType: row.depType,
    currentValue: row.currentValue,
    currentVersion: row.currentVersion,
    lockedVersion: row.lockedVersion,
    versioning: row.versioning,
    registryUrls: registryUrls.length > 0 ? registryUrls : undefined,
    lockFiles: file.lockFiles,
    categories,
  };
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => !isNullOrUndefined(value)),
  );
}

function reportedFile(file: ExtractedPackageFile): ReportedFile {
  return {
    ...file,
    deps: file.deps.map((row) => {
      const dep = descriptorOf(file, row);
      return dep === undefined ? row : { ...row, dep };
    }),
  };
}

export function sectionOf(outcome: ExtractOutcome): ExtractSection {
  const { otherFiles, ...rest } = outcome;
  return {
    ...(rest.ok ? { ...rest, file: reportedFile(rest.file) } : rest),
    ...(otherFiles ? { otherFiles: otherFiles.map(reportedFile) } : {}),
  };
}

/** What is missing when a manager that reads many files got only some of them. */
const REPOSITORY_HINTS: Readonly<Record<string, string>> = {
  flux:
    "A HelmRelease whose HelmRepository is not among them has no registry and the skipReason " +
    "`unknown-registry`.",
  gradle:
    "Versions and registries can come from gradle.properties, a version catalog " +
    "(gradle/*.versions.toml), settings.gradle or a build file in a parent directory; a " +
    "dependency whose version is set in a file that was not passed is missing here.",
  maven:
    "Properties and registries can come from a parent pom.xml or settings.xml; without that " +
    "file the version stays a `${property}`, with the skipReason `version-placeholder`.",
};

export function repositoryNote(manager: string): string[] {
  const hint = REPOSITORY_HINTS[manager];
  return hint === undefined
    ? []
    : [
        `${manager} reads all its files together, and saw only the files passed in this call. ` +
          `${hint} To add a file, ${HOW_TO_PASS}. A dependency is listed under the file that ` +
          "holds its version, which can be one of `otherFiles`.",
      ];
}

/** Lock files that make pep621 win over poetry. */
const PEP621_LOCK_FILES = new Intl.ListFormat("en-GB", { type: "disjunction" }).format(
  lockFiles.pep621,
);

/** `locks` are the supplied lock files that decided it. */
export function supersededNote(manager: string, by: string, locks: readonly string[] = []): string {
  return (
    (locks.length > 0 ? `Because of ${locks.join(", ")}, ` : "") +
    `Renovate drops these ${manager} rows for this file and keeps ${by}'s. A dependency listed ` +
    `only here is not updated, and \`matchManagers: ["${manager}"]\` matches nothing in it.` +
    (manager === "pep621"
      ? ` Exception: when the repository has a ${PEP621_LOCK_FILES} for this file, pep621's ` +
        `rows win and ${by}'s are dropped. No such file was passed; ${HOW_TO_PASS}.`
      : "")
  );
}

export function supersedingNote(
  manager: string,
  over: string,
  locks: readonly string[] = [],
): string {
  if (locks.length > 0) {
    return (
      `Because of ${locks.join(", ")}, Renovate keeps these ${manager} rows for this file, even ` +
      `if ${over} can read it too.`
    );
  }
  return (
    `Renovate keeps these rows and drops ${over}'s for this file` +
    (over === "pep621"
      ? `, unless the repository has a ${PEP621_LOCK_FILES} for it: then ${over}'s rows win and ` +
        `these ${manager} rows are dropped. No such file was passed; ${HOW_TO_PASS}.`
      : ".")
  );
}

/** Upstream fills them in a step over the whole repository, which the engine skips. */
export const NPM_LOCK_NOTE =
  "npm's rows have no `lockedVersion` here: this tool does not read it from npm lock files.";

/** When bun or deno, which this tool cannot run, takes a package.json from npm. */
export function packageJsonTakeoverNote(takers: readonly string[]): string {
  const cases: Record<string, string> = {
    bun: "bun, when a bun.lock or bun.lockb sits next to it or in the workspace root that lists it",
    deno: "deno, when it belongs to a deno workspace or a deno.lock sits next to it",
  };
  return (
    `Another manager can take this file over from npm: ${takers.map((name) => cases[name]).join("; ")}. ` +
    'Renovate then drops these npm rows and `matchManagers: ["npm"]` matches nothing in the ' +
    "file. This tool runs neither, but a lock file next to the package.json decides it; " +
    `${HOW_TO_PASS}.`
  );
}

/** Where each manager also looks for registries, besides the file itself. */
const REGISTRY_FILES: Readonly<Record<string, readonly string[]>> = registry;

/** Without this, "no registry" reads as "Renovate ignores the private one". */
export function noRegistryNote(
  file: ExtractedPackageFile,
  filesRead: readonly string[] = [],
): string | undefined {
  // npm's other files take registries from elsewhere: only a package.json reads those above.
  const others =
    file.manager === "npm" && !file.fileName.endsWith("package.json")
      ? undefined
      : REGISTRY_FILES[file.manager];
  // Maven's extractor adds Maven Central to every row, so that is no sign of a registry.
  const found =
    file.npmrc !== undefined ||
    file.registryUrls !== undefined ||
    file.additionalRegistryUrls !== undefined ||
    file.deps.some((dep) => (dep.registryUrls ?? []).some((url) => url !== mavenCentral));
  const missing = (others ?? []).filter(
    (name) => !filesRead.some((path) => path.toLowerCase().endsWith(name.toLowerCase())),
  );
  return found || missing.length === 0
    ? undefined
    : "No registry found. A file that was not passed can set one for Renovate too: " +
        `${missing.join(", ")}. If the repository has one, ${HOW_TO_PASS}.`;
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
  if (customManagers.includes(manager) || manager.startsWith("custom.")) {
    return [
      "A custom manager runs only with its `customManagers` block: pass the config that has it " +
        "(`runId` over MCP, `--config` for `rcd extract`) or the block itself (`customManager`, " +
        "MCP only).",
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

const NOT_RUN: Readonly<Record<NotRunReason, string>> = {
  "repository-disabled": "the config sets `enabled: false` for the whole repository",
  "manager-disabled": "the manager is disabled",
  "not-in-enabledManagers": "`enabledManagers` does not list the manager",
  "path-filtered": "ignorePaths or includePaths keeps the file out",
  "no-pattern-match": "its managerFilePatterns do not match the file name",
  "unknown-customType": "Renovate has no such customType",
};

function reasonsText(claim: ManagerClaim): string {
  return claim.notRunBecause.map((reason) => NOT_RUN[reason]).join("; ");
}

/** For a manager the caller forced although the config would not run it. */
export function notRunNote(claim: ManagerClaim): string | undefined {
  return claim.notRunBecause.length === 0
    ? undefined
    : `With this config Renovate does not run ${claim.manager} on this file: ${reasonsText(claim)}.`;
}

function claimName({ manager, customManager }: ManagerClaim): string {
  return customManager === undefined ? manager : `${manager} (customManagers[${customManager}])`;
}

/** Why the config runs no manager, or no block of type `only`, on the file. */
export function notRunMessage(fileName: string, plan: ExtractionPlan, only?: string): string {
  const { selected, ignoredBy } = plan.fileSelection;
  const start = `With this config Renovate extracts nothing from ${fileName}`;
  const claims = plan.claims.filter(({ manager }) => only === undefined || manager === only);
  const matching = claims.filter((claim) => claim.matchedPatterns.length > 0);
  if (!selected) {
    return ignoredBy.length > 0
      ? `${start}: ignorePaths excludes it (${ignoredBy.join(", ")})`
      : `${start}: no includePaths entry matches it`;
  }
  if (matching.length > 0) {
    const reasons = matching.map((claim) => `${claimName(claim)}: ${reasonsText(claim)}`);
    return `${start}. ${reasons.join(". ")}`;
  }
  const blocks = claims.filter((claim) => claim.customManager !== undefined).length;
  const custom =
    blocks > 0
      ? ` (${plural(blocks, "customManagers block")} checked)`
      : only === undefined
        ? ""
        : ", and the config has no such block";
  return `${start}: no ${only ?? "manager"}'s file patterns match it${custom}`;
}

/** A warning per pattern that works here and that Renovate would refuse. */
export function re2Note(config: Record<string, unknown>): string[] {
  return findRe2Incompatibilities(config).map(
    ({ path, syntax }) =>
      `${path} uses ${syntax.join(" and ")}. Renovate compiles patterns with RE2, which does not ` +
      "support that, and refuses the pattern. This tool uses JavaScript's RegExp, which accepts " +
      "it, so a match shown here will not happen in Renovate.",
  );
}

/** What a custom manager's section means. */
export function customSectionNotes(section: ExtractSection, block: CustomManagerInput): string[] {
  const { matchStrings = [], problems = [] } = section.explanation ?? {};
  const failed = !section.ok && section.reason === "extract-error";
  return [
    ...(!section.ok && section.reason === "no-deps"
      ? ["The block runs on this file, but its matchStrings extract nothing from it."]
      : []),
    ...matchStrings.flatMap(({ index, problem }) =>
      problem === undefined ? [] : [`matchStrings[${index}] ${problem}`],
    ),
    ...problems,
    ...re2Note(block),
    ...(failed && block.customType === "regex"
      ? [
          "This tool compiles patterns with JavaScript's RegExp. Syntax only RE2 has, such as (?i) " +
            "or (?P<name>…), fails here and works in Renovate.",
        ]
      : []),
  ];
}
