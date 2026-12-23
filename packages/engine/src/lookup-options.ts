import { DATASOURCE_DEFAULT_VERSIONINGS } from "./registry-names.generated";
import { isNonEmptyString, isNullOrUndefined, isPlainObject, isString, ownValue } from "./is";
import { jsonEqual, jsonText } from "./json";
import { listDatasourceNames, listManagerNames } from "./registries";
import { getManagerConfig, loadApplyPackageRules, mergeChildConfig } from "./renovate-adapter";
import type { DependencyDescriptor } from "./simulate-package-rules";

/**
 * The options one dependency's version lookup runs with. Renovate resolves them
 * before it knows an update, so this is not the simulator's per-update config:
 * no rule or block that needs the update type has any effect here.
 */

export type LookupConfig = Record<string, unknown>;

/** Read before the package's sourceUrl is known (upstream `process/fetch.js`). */
const EARLY_OPTIONS: readonly string[] = ["versioning", "extractVersion", "versionCompatibility"];

/** Every option the lookup reads to choose a version and write the new value. */
const LOOKUP_OPTIONS: readonly string[] = [
  ...EARLY_OPTIONS,
  "allowedVersions",
  "followTag",
  "ignoreUnstable",
  "maxMajorIncrement",
  "rangeStrategy",
  "respectLatest",
  "separateMajorMinor",
  "separateMinorPatch",
  "separateMultipleMajor",
  "separateMultipleMinor",
];

/** Descriptor fields that exist only after the lookup, or in a later stage of it. */
const NOT_YET_KNOWN: ReadonlySet<string> = new Set([
  "currentVersion",
  "currentVersionTimestamp",
  "isBreaking",
  "isBump",
  "mergeConfidenceLevel",
  "newName",
  "newValue",
  "sourceUrl",
  "updateType",
] satisfies (keyof DependencyDescriptor)[]);

export type VersioningSource =
  | "the dependency"
  | "a packageRule"
  | "the config or the manager's defaults"
  | "the datasource's default"
  | "Renovate's fallback";

export interface LookupOptions {
  /** Before the registry answered: versioning, extractVersion, versionCompatibility. */
  early: LookupConfig;
  /** After it: everything else. */
  late: LookupConfig;
  versioning: string;
  versioningSource: VersioningSource;
  notes: string[];
}

async function applyPackageRules(config: LookupConfig, stage: string): Promise<LookupConfig> {
  const apply = await loadApplyPackageRules();
  return apply(config, stage);
}

function rulesOf(config: LookupConfig): LookupConfig[] {
  return Array.isArray(config.packageRules) ? config.packageRules.filter(isPlainObject) : [];
}

/** Without the matchConfidence rules: their matcher throws for lack of an API token. */
function withUsableRules(config: LookupConfig, notes: string[]): LookupConfig {
  const rules = rulesOf(config);
  const usable = rules.filter((rule) => !("matchConfidence" in rule));
  if (usable.length < rules.length) {
    notes.push(
      "rules with matchConfidence were left out: they need a Merge Confidence token, and without one a real run stops",
    );
  }
  return { ...config, packageRules: usable };
}

function dependencyFields(dep: DependencyDescriptor): LookupConfig {
  const name = dep.packageName ?? dep.depName;
  const fields: LookupConfig = { ...dep, packageName: name, depName: dep.depName ?? name };
  // Managers extract a currentVersion only for an exact `==1.2.3`.
  const exact = dep.currentValue?.replace(/^==\s*/, "") === dep.currentVersion;
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) =>
        value !== undefined && (!NOT_YET_KNOWN.has(key) || (key === "currentVersion" && exact)),
    ),
  );
}

function noteDependencyGaps(dep: DependencyDescriptor, notes: string[]): void {
  const { datasource, manager } = dep;
  if (datasource === undefined) {
    notes.push("the dependency has no datasource, so its default versioning is unknown");
  } else if (!datasource.startsWith("custom.") && !listDatasourceNames().includes(datasource)) {
    notes.push(`"${datasource}" is not a Renovate datasource; a real run looks nothing up`);
  }
  if (manager === undefined) {
    notes.push(
      "the dependency has no manager, so the manager's versioning and rangeStrategy were not applied: newValue can differ from a real run",
    );
  } else if (
    !listManagerNames().includes(manager) &&
    manager !== "regex" &&
    manager !== "jsonata"
  ) {
    notes.push(`"${manager}" is not a Renovate manager, so no rangeStrategy was applied`);
  }
  if (dep.newValue !== undefined || dep.updateType !== undefined) {
    notes.push("newValue and updateType of the dependency are ignored: the lookup computes them");
  }
}

/** What upstream `getDefaultVersioning` returns for a datasource without its own. */
const FALLBACK_VERSIONING = "semver-coerced";

/** Upstream `process/fetch.js` and the first half of `lookup/index.js`. */
export async function resolveLookupOptions(
  config: LookupConfig,
  dep: DependencyDescriptor,
): Promise<LookupOptions> {
  const notes: string[] = [];
  noteDependencyGaps(dep, notes);
  const usable = withUsableRules(config, notes);
  const base = mergeChildConfig(
    dep.manager === undefined ? usable : getManagerConfig(usable, dep.manager),
    dependencyFields(dep),
  ) as LookupConfig;

  let versioningSource: VersioningSource = isNonEmptyString(dep.versioning)
    ? "the dependency"
    : "the config or the manager's defaults";
  if (isNullOrUndefined(base.versioning)) {
    const own = isString(base.datasource)
      ? ownValue(DATASOURCE_DEFAULT_VERSIONINGS, base.datasource)
      : undefined;
    base.versioning = own ?? FALLBACK_VERSIONING;
    versioningSource =
      base.versioning === FALLBACK_VERSIONING ? "Renovate's fallback" : "the datasource's default";
  }
  const early = await applyPackageRules(base, "pre-lookup");
  if (early.versioning !== base.versioning) {
    versioningSource = "a packageRule";
  }

  const { sourceUrl } = dep;
  const late = await applyPackageRules(
    sourceUrl === undefined ? early : { ...early, sourceUrl },
    "source-url",
  );
  for (const key of EARLY_OPTIONS) {
    if (!jsonEqual(early[key], late[key])) {
      notes.push(
        `a rule that matches on sourceUrl sets \`${key}\`, which has no effect: Renovate learns the sourceUrl after it used \`${key}\``,
      );
    }
  }
  return { early, late, versioning: String(early.versioning), versioningSource, notes };
}

/** Rules with matchCurrentAge see the timestamp only once the current version is known. */
export async function applyCurrentAgeRules(
  config: LookupConfig,
  dep: DependencyDescriptor,
): Promise<LookupConfig> {
  const { currentVersionTimestamp } = dep;
  const byAge = rulesOf(config).some((rule) => isNonEmptyString(rule.matchCurrentAge));
  return byAge && currentVersionTimestamp !== undefined
    ? await applyPackageRules({ ...config, currentVersionTimestamp }, "current-timestamp")
    : config;
}

/**
 * What changes once Renovate knows the update type: lookup options that come too
 * late to act, and the settings that hold or drop the update afterwards.
 */
export async function updateTypeNotes(
  config: LookupConfig,
  updateType: string,
  currentVersion: string,
): Promise<string[]> {
  const block = config[updateType];
  const flag = `is${updateType.charAt(0).toUpperCase()}${updateType.slice(1)}`;
  const input = { ...config, currentVersion, updateType, [flag]: true };
  const typed = await applyPackageRules(
    isPlainObject(block) ? (mergeChildConfig(input, block) as LookupConfig) : input,
    "update-type",
  );
  const notes = LOOKUP_OPTIONS.filter((key) => !jsonEqual(config[key], typed[key])).map(
    (key) =>
      `\`${key}: ${jsonText(typed[key])}\` is set for ${updateType} updates only and has no effect: ` +
      "Renovate reads it before it knows the update type",
  );
  if (typed.enabled === false && config.enabled !== false) {
    notes.push(
      `the config disables ${updateType} updates, so Renovate drops them after the lookup`,
    );
  }
  if (isNonEmptyString(typed.minimumReleaseAge)) {
    notes.push(
      `minimumReleaseAge is "${typed.minimumReleaseAge}" for ${updateType} updates: Renovate can hold a new release ` +
        "or offer an older one. Release dates are not checked here",
    );
  }
  return notes;
}

/** Settings that decide the outcome but need data this check does not have. */
export function unmodelledOptionNotes({ early, late }: LookupOptions): string[] {
  const notes: string[] = [];
  const { ignoreDeps } = early;
  if (Array.isArray(ignoreDeps) && ignoreDeps.includes(early.depName)) {
    notes.push("the dependency is in ignoreDeps, so a real run looks nothing up");
  } else if (early.enabled === false) {
    notes.push("the config disables this dependency, so a real run looks nothing up");
  }
  if (isNonEmptyString(late.followTag)) {
    notes.push(
      `followTag is "${late.followTag}": a real run considers only the version with that tag. Tags are not known here`,
    );
  }
  if (early.constraintsFiltering === "strict") {
    notes.push("constraintsFiltering is strict: a real run can drop more versions than this check");
  }
  if (late.rollbackPrs === true) {
    notes.push("rollbackPrs is on: rollbacks to a lower version are not checked here");
  }
  if (late.isVulnerabilityAlert === true) {
    notes.push("isVulnerabilityAlert is set: the choice of a fixed version is not checked here");
  }
  return notes;
}

/** The lookup options that are set, without the two that the answer names itself. */
export function shownOptions({ early, late }: LookupOptions): LookupConfig {
  const shown: LookupConfig = {};
  for (const key of LOOKUP_OPTIONS) {
    const value = EARLY_OPTIONS.includes(key) ? early[key] : late[key];
    if (key !== "versioning" && key !== "rangeStrategy" && !isNullOrUndefined(value)) {
      shown[key] = value;
    }
  }
  return shown;
}
