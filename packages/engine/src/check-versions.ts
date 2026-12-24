import { fallbackVersioning } from "../data/datasources.generated.json";
import { errorMessage } from "./errors";
import { isNonEmptyString, isString } from "./is";
import {
  applyCurrentAgeRules,
  type LookupConfig,
  type LookupOptions,
  resolveLookupOptions,
  shownOptions,
  unmodelledOptionNotes,
  updateTypeNotes,
  type VersioningSource,
} from "./lookup-options";
import { enqueueEngineTask } from "./pipeline";
import { listManagerNames } from "./registries";
import {
  classifyRelease,
  compileTemplate,
  filterVersions,
  getBucket,
  getRegexPredicate,
  getVersioningApi,
  GlobalConfig,
  matchVersionCompatibility,
  memCache,
  regEx,
  resolveCurrentVersion,
  restoreVersionCompatibility,
  type VersioningApi,
} from "./renovate-adapter";
import { type EffectiveRangeStrategy, effectiveRangeStrategy } from "./simulate-effects";
import type { DependencyDescriptor } from "./simulate-package-rules";

export type { EffectiveRangeStrategy } from "./simulate-effects";

/**
 * Renovate's version lookup on versions the caller supplies instead of a registry:
 * which filter drops each one, and what would be written for the rest. The filters,
 * the versioning modules and the bucketing are Renovate's own; the loops around them
 * follow upstream `lookup/index.js`, and check-versions.node.test.ts compares the two.
 *
 * Only the CLI imports this (`./check-versions`), so it stays out of the app bundle.
 */

/** The filters in the order Renovate applies them. */
export type VersionFilter =
  | "extractVersion"
  | "versionCompatibility"
  | "versioning"
  | "duplicate"
  | "in-range-only"
  | "not-newer"
  | "maxMajorIncrement"
  | "allowedVersions"
  | "ignoreUnstable"
  | "compatibility";

export type CandidateOutcome =
  /** Renovate offers this version. */
  | "update"
  /** Passed every filter, but a higher version wins the same update. */
  | "superseded"
  /** Passed every filter, but the value in the file would stay the same. */
  | "no-change"
  /** Renovate computed a lower value and skips it. */
  | "downgrade"
  | "dropped";

export interface VersionCandidate {
  /** As supplied. */
  version: string;
  /** What the versioning sees, where extractVersion or versionCompatibility changed it. */
  comparedAs?: string;
  outcome: CandidateOutcome;
  /** The first filter that dropped it. */
  droppedBy?: VersionFilter;
  reason: string;
  updateType?: "major" | "minor" | "patch";
  /** What Renovate writes into the file. */
  newValue?: string | null;
  /** The file keeps its value and only the lock file changes. */
  isLockfileUpdate?: boolean;
  /** The versioning module threw instead of computing a new value. */
  newValueError?: string;
  warnings?: string[];
}

export interface VersionCheck {
  versioning: string;
  versioningSource: VersioningSource;
  /** Absent without a built-in manager. */
  rangeStrategy?: EffectiveRangeStrategy;
  /** The other options the lookup reads, where set. */
  options: Record<string, unknown>;
  /** The version Renovate treats `currentValue` as being at. */
  currentVersion?: string;
  /** Set when the lookup ends before it decides about the candidates. */
  stopped?: string;
  /** In the order supplied. Empty when `stopped` is set. */
  candidates: VersionCandidate[];
  /** `rangeStrategy: pin` also replaces the range by this exact value. */
  pin?: string;
  notes: string[];
  notModelled: string;
}

export interface VersionCheckInput {
  /** The effective config (a run's `finalConfig`). */
  config: LookupConfig;
  dep: DependencyDescriptor;
  candidates: readonly string[];
}

const NOT_MODELLED =
  "Only the supplied versions are known. Not modelled: the registry (missing or deprecated " +
  "releases, and dist-tags such as `latest`, which respectLatest and followTag read), " +
  "constraintsFiltering, minimumReleaseAge, minimumConfidence, digests, replacements, rollbacks " +
  "and the choice of a version that fixes a vulnerability.";

interface Entry {
  version: string;
  /** The supplied string; absent for the current version, which this check adds. */
  supplied?: string;
}

interface Current {
  /** `currentValue`, or its version part under versionCompatibility. */
  compareValue: string | undefined;
  compatibility: string | undefined;
  /** Only a lock file names the version. */
  unconstrained: boolean;
}

interface WriteInput {
  late: LookupConfig;
  compareValue: string | undefined;
  fromVersion: string;
  strategy: string | null;
  all: ReadonlySet<string>;
}

type Written = Omit<VersionCandidate, "version">;
type Found = Pick<VersionCheck, "candidates" | "currentVersion" | "pin" | "rangeStrategy">;

/** Ends the lookup, where upstream sets a skipReason. */
class LookupStopped extends Error {}

/** Upstream `extractVersionFromGroups`. */
function versionFromGroups(groups: Record<string, string> | undefined): string | undefined {
  if (!groups) {
    return undefined;
  }
  const { version, major, minor, patch, prerelease, build } = groups;
  if (version || !major) {
    return version;
  }
  return (
    `${major}.${minor ?? "0"}.${patch ?? "0"}` +
    (prerelease ? `-${prerelease}` : "") +
    (build ? `+${build}` : "")
  );
}

class Lookup {
  private readonly api: VersioningApi;
  private readonly early: LookupConfig;
  /** By supplied version. */
  private readonly dropped = new Map<string, Written>();

  constructor(
    private readonly options: LookupOptions,
    private readonly dep: DependencyDescriptor,
    private readonly notes: string[],
  ) {
    this.early = options.early;
    this.api = getVersioningApi(options.versioning);
    const [name] = options.versioning.split(":");
    if (name === "conda") {
      throw new LookupStopped(
        "this tool cannot check conda versions, because its build leaves the conda parser out. Renovate supports them",
      );
    }
    if (name !== fallbackVersioning && this.api === getVersioningApi(fallbackVersioning)) {
      notes.push(
        `"${options.versioning}" is not a versioning; Renovate uses ${fallbackVersioning}`,
      );
    }
  }

  async run(candidates: readonly string[]): Promise<Found> {
    const { api, dep } = this;
    const { compareValue, compatibility, unconstrained } = this.current();
    const releases = this.releases(candidates, compatibility, compareValue);
    const rangeStrategy = this.rangeStrategy();
    const effective = rangeStrategy?.effective ?? null;
    const currentVersion = this.currentVersion(compareValue, effective, releases);
    const late = await applyCurrentAgeRules(this.options.late, dep);
    const survivors = this.filter(late, releases, currentVersion, {
      compareValue,
      compatibility,
      unconstrained,
    });
    const winners = this.winners(late, survivors, currentVersion);
    const input: WriteInput = {
      late,
      compareValue,
      fromVersion: dep.lockedVersion ?? currentVersion,
      strategy: effective === "pin" ? "replace" : effective,
      all: new Set(releases.map((release) => release.version)),
    };
    const results = candidates.map((version): VersionCandidate => {
      const survivor = survivors.find((entry) => entry.supplied === version);
      if (!survivor) {
        return { version, outcome: "dropped", reason: "", ...this.dropped.get(version) };
      }
      const winner = winners.get(survivor.version);
      return {
        version,
        ...(survivor.version === version ? {} : { comparedAs: survivor.version }),
        ...this.written(input, survivor.version),
        ...(winner === undefined || winner === survivor.version
          ? {}
          : { outcome: "superseded", reason: `${winner} is higher and lands in the same update` }),
      };
    });
    await this.noteUpdateTypes(late, releases, currentVersion);
    const pins = effective === "pin" && compareValue && !api.isSingleVersion(compareValue);
    return {
      currentVersion,
      candidates: results,
      ...(rangeStrategy ? { rangeStrategy } : {}),
      ...(pins ? { pin: api.getPinnedValue?.(currentVersion) ?? currentVersion } : {}),
    };
  }

  /** What the versions are compared with, or the reason there is no lookup. */
  private current(): Current {
    const { api, early, dep } = this;
    const { currentValue } = dep;
    const match = matchVersionCompatibility(early);
    if (isString(early.versionCompatibility) && !match) {
      this.notes.push(
        "versionCompatibility does not match currentValue, so Renovate compares the whole currentValue",
      );
    }
    const compareValue = match ? match.compareValue : currentValue;
    const unconstrained = dep.lockedVersion !== undefined && currentValue === undefined;
    if (!unconstrained) {
      if (compareValue === undefined) {
        throw new LookupStopped("the dependency has no currentValue (skipReason: invalid-value)");
      }
      if (!api.isValid(compareValue)) {
        throw new LookupStopped(
          `"${compareValue}" is not valid for the ${this.options.versioning} versioning (skipReason: invalid-value)`,
        );
      }
      if (early.updatePinnedDependencies === false && api.isSingleVersion(compareValue)) {
        throw new LookupStopped(
          "updatePinnedDependencies is false and currentValue is an exact version (skipReason: is-pinned)",
        );
      }
    }
    return { compareValue, compatibility: match?.currentCompatibility, unconstrained };
  }

  private currentVersion(
    compareValue: string | undefined,
    strategy: string | null,
    releases: readonly Entry[],
  ): string {
    const { lockedVersion } = this.dep;
    const { api } = this;
    const found = resolveCurrentVersion(
      compareValue,
      lockedVersion,
      api,
      strategy,
      undefined,
      releases,
    );
    if (found === undefined) {
      throw new LookupStopped(
        `no known version satisfies "${compareValue ?? ""}", so there is no current version to update from. ` +
          "Set currentVersion or lockedVersion on the dependency, or supply the release in use too",
      );
    }
    if (!api.isVersion(found)) {
      throw new LookupStopped(
        `the current version "${found}" is not a version for the ${this.options.versioning} versioning (skipReason: invalid-version)`,
      );
    }
    if (
      lockedVersion === undefined &&
      compareValue !== undefined &&
      !api.isVersion(compareValue) &&
      releases.some(({ version, supplied }) => version === found && supplied !== undefined)
    ) {
      this.notes.push(
        `"${compareValue}" is a range, and of the versions known here Renovate takes ${found} as the current one. ` +
          "With other releases in the range, or a lockedVersion, it can be another version",
      );
    }
    return found;
  }

  private drop(entry: Entry, droppedBy: VersionFilter, reason: string): void {
    const { supplied, version } = entry;
    if (supplied !== undefined) {
      this.dropped.set(supplied, {
        ...(version === supplied ? {} : { comparedAs: version }),
        outcome: "dropped",
        droppedBy,
        reason,
      });
    }
  }

  /** Upstream `applyDatasourceFilters`, plus the current version as a release. */
  private releases(
    candidates: readonly string[],
    compatibility: string | undefined,
    compareValue: string | undefined,
  ): Entry[] {
    const { api, dep } = this;
    const releases = new Map<string, Entry>();
    for (const supplied of new Set(candidates)) {
      const entry = this.parse({ version: supplied, supplied }, compatibility);
      if (!entry) {
        continue;
      }
      const first = releases.get(entry.version);
      if (first) {
        this.drop(entry, "duplicate", `the same version as ${first.supplied ?? first.version}`);
      } else {
        releases.set(entry.version, entry);
      }
    }
    for (const version of [compareValue, dep.lockedVersion, dep.currentVersion]) {
      if (version !== undefined && api.isVersion(version) && !releases.has(version)) {
        releases.set(version, { version });
      }
    }
    return [...releases.values()].toSorted((a, b) => api.sortVersions(a.version, b.version));
  }

  /** The version inside a registry's version string, or undefined once it is dropped. */
  private parse(entry: Entry, compatibility: string | undefined): Entry | undefined {
    const { early } = this;
    const parsed = { ...entry };
    if (isNonEmptyString(early.extractVersion)) {
      const version = versionFromGroups(regEx(early.extractVersion).exec(parsed.version)?.groups);
      if (!version) {
        this.drop(parsed, "extractVersion", "extractVersion does not match it");
        return undefined;
      }
      parsed.version = version;
    }
    if (isNonEmptyString(early.versionCompatibility)) {
      const groups = regEx(early.versionCompatibility).exec(parsed.version)?.groups;
      if (!groups?.version || groups.compatibility !== compatibility) {
        const reason = groups?.version
          ? `its compatibility part is "${groups.compatibility ?? ""}", that of currentValue is "${compatibility ?? ""}"`
          : "versionCompatibility does not match it";
        this.drop(parsed, "versionCompatibility", reason);
        return undefined;
      }
      parsed.version = groups.version;
    }
    if (!this.api.isVersion(parsed.version)) {
      const reason = `the ${this.options.versioning} versioning does not accept "${parsed.version}" as a version`;
      this.drop(parsed, "versioning", reason);
      return undefined;
    }
    return parsed;
  }

  private rangeStrategy(): EffectiveRangeStrategy | undefined {
    const { manager } = this.dep;
    return manager !== undefined && listManagerNames().includes(manager)
      ? effectiveRangeStrategy(this.options.late, this.dep)
      : undefined;
  }

  /** `filterVersions` once per filter, each time with one more option switched on. */
  private filter(
    late: LookupConfig,
    releases: readonly Entry[],
    currentVersion: string,
    { compareValue, unconstrained }: Current,
  ): Entry[] {
    const { api } = this;
    const { versioning } = this.options;
    let left = releases;
    const keep = (
      kept: readonly Entry[],
      filter: VersionFilter,
      reason: (version: string) => string,
    ) => {
      for (const entry of left) {
        if (!kept.includes(entry)) {
          this.drop(entry, filter, reason(entry.version));
        }
      }
      left = kept;
    };
    if (late.rangeStrategy === "in-range-only" && !unconstrained && compareValue !== undefined) {
      keep(
        left.filter((entry) => api.matches(entry.version, compareValue)),
        "in-range-only",
        () => `rangeStrategy is in-range-only and "${compareValue}" does not include it`,
      );
    }

    // Every step starts from here, because the filters read the current release too.
    const all = left;
    const enabled: LookupConfig = { depName: late.depName, versioning: late.versioning };
    const upstream = () => filterVersions(enabled, currentVersion, undefined, all, api);
    keep(upstream(), "not-newer", () => `not newer than the current version ${currentVersion}`);
    enabled.maxMajorIncrement = late.maxMajorIncrement;
    keep(
      upstream(),
      "maxMajorIncrement",
      (version) =>
        `major ${String(api.getMajor(version))} is more than ${String(late.maxMajorIncrement)} above the current ${String(api.getMajor(currentVersion))}`,
    );
    const allowed = this.readAllowedVersions(late.allowedVersions, currentVersion);
    enabled.allowedVersions = late.allowedVersions;
    keep(upstream(), "allowedVersions", () => `allowedVersions ${allowed} does not include it`);
    enabled.ignoreUnstable = late.ignoreUnstable;
    keep(
      upstream(),
      "ignoreUnstable",
      () => `ignoreUnstable is on, and the ${versioning} versioning reads it as a pre-release`,
    );
    keep(
      left.filter((entry) => unconstrained || api.isCompatible(entry.version, compareValue)),
      "compatibility",
      () => `not compatible with "${compareValue ?? ""}" for the ${versioning} versioning`,
    );
    return [...left];
  }

  /** How Renovate reads the option: as a regex, else in the versioning, else as semver. */
  private readAllowedVersions(allowedVersions: unknown, currentVersion: string): string {
    const { api } = this;
    const { versioning } = this.options;
    if (!isNonEmptyString(allowedVersions)) {
      return "";
    }
    const text = compileTemplate(allowedVersions, {
      currentVersion,
      major: api.getMajor(currentVersion),
      minor: api.getMinor(currentVersion),
      patch: api.getPatch(currentVersion),
    });
    if (getRegexPredicate(text)) {
      return `"${text}" (a regex)`;
    }
    if (api.isValid(text)) {
      return `"${text}" (${versioning} syntax)`;
    }
    this.notes.push(
      `allowedVersions "${text}" is not valid for the ${versioning} versioning, so Renovate reads it as a semver range`,
    );
    return `"${text}" (a semver range)`;
  }

  /** For each survivor, the version that wins its update: the highest in its bucket. */
  private winners(
    late: LookupConfig,
    survivors: readonly Entry[],
    currentVersion: string,
  ): ReadonlyMap<string, string> {
    const { api } = this;
    const bucketOf = ({ version }: Entry) =>
      getBucket(late, currentVersion, version, api) ?? `no bucket: ${version}`;
    // The survivors are sorted, so the last one of a bucket stays.
    const best = new Map(survivors.map((entry) => [bucketOf(entry), entry.version]));
    return new Map(
      survivors.map((entry) => [entry.version, best.get(bucketOf(entry)) ?? entry.version]),
    );
  }

  /** Upstream `generateUpdate` and the checks after it. */
  private written(input: WriteInput, newVersion: string): Written {
    const { api, early, dep } = this;
    const { late, compareValue, fromVersion, strategy } = input;
    const { value, error } = this.newValue(input, newVersion);
    const update = { newValue: value };
    restoreVersionCompatibility(early, compareValue, [update]);
    const warnings = this.rangeWarnings(input, newVersion, value);
    const facts = {
      updateType: classifyRelease(api, fromVersion, newVersion),
      newValue: update.newValue,
      ...(error === undefined ? {} : { newValueError: error }),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
    if (!value || value === compareValue) {
      return dep.lockedVersion !== undefined && strategy === "update-lockfile"
        ? {
            ...facts,
            outcome: "update",
            isLockfileUpdate: true,
            reason: `only the lock file changes, from ${dep.lockedVersion}`,
          }
        : { ...facts, outcome: "no-change", reason: this.unchanged(input, newVersion, error) };
    }
    if (
      compareValue &&
      api.isVersion(value) &&
      api.isVersion(compareValue) &&
      api.isGreaterThan(compareValue, value)
    ) {
      return {
        ...facts,
        outcome: "downgrade",
        reason:
          `the ${this.options.versioning} versioning returned a value lower than the current one, and Renovate ` +
          'skips it (log: "Unexpected downgrade detected: skipping")',
      };
    }
    if (late.rangeStrategy === "in-range-only") {
      return {
        ...facts,
        outcome: "no-change",
        reason: "rangeStrategy is in-range-only, and this update would change the value",
      };
    }
    return { ...facts, outcome: "update", reason: "passed every filter" };
  }

  private newValue(
    { compareValue, fromVersion, strategy, all }: WriteInput,
    newVersion: string,
  ): { value: string | null | undefined; error?: string } {
    if (!compareValue) {
      return { value: compareValue };
    }
    try {
      const value = this.api.getNewValue({
        currentValue: compareValue,
        rangeStrategy: strategy,
        currentVersion: fromVersion,
        newVersion,
        allVersions: all,
      });
      return { value };
    } catch (err) {
      return { value: compareValue, error: errorMessage(err) };
    }
  }

  private unchanged(
    { compareValue, strategy }: WriteInput,
    newVersion: string,
    error: string | undefined,
  ): string {
    if (error !== undefined) {
      return `the ${this.options.versioning} versioning threw "${error}". Renovate then keeps currentValue, so there is no update`;
    }
    const why = this.includes(compareValue, newVersion)
      ? `"${compareValue ?? ""}" already includes this version`
      : `the ${this.options.versioning} versioning returned no other value`;
    const lock =
      strategy === "update-lockfile"
        ? ". If a lock file pins the dependency, set lockedVersion on it"
        : "";
    return `the value stays the same with rangeStrategy ${strategy ?? "unset"}: ${why}${lock}`;
  }

  /** Undefined where the versioning cannot tell. */
  private includes(range: string | null | undefined, version: string): boolean | undefined {
    try {
      return range && this.api.isValid(range) ? this.api.matches(version, range) : undefined;
    } catch {
      return undefined;
    }
  }

  /** New values that leave out a version they should include. */
  private rangeWarnings(
    { compareValue, fromVersion, strategy }: WriteInput,
    newVersion: string,
    value: string | null | undefined,
  ): string[] {
    if (!value || value === compareValue) {
      return [];
    }
    const warnings: string[] = [];
    if (this.includes(value, newVersion) === false) {
      warnings.push(`"${value}" does not include ${newVersion}`);
    }
    if (strategy === "widen" && this.includes(value, fromVersion) === false) {
      warnings.push(
        `"${value}" no longer includes ${fromVersion}, although rangeStrategy is widen`,
      );
    }
    return warnings;
  }

  private async noteUpdateTypes(
    late: LookupConfig,
    releases: readonly Entry[],
    currentVersion: string,
  ): Promise<void> {
    const { api } = this;
    const types = new Set(
      releases
        .filter(({ version }) => api.isGreaterThan(version, currentVersion))
        .map(({ version }) => classifyRelease(api, currentVersion, version)),
    );
    for (const type of types) {
      this.notes.push(...(await updateTypeNotes(late, type, currentVersion)));
    }
  }
}

/** Renovate's `config-validation` error keeps its text in other fields. */
function stopReason(err: unknown): string {
  const { validationError, validationMessage } = err as Record<string, unknown>;
  return isString(validationError) && isString(validationMessage)
    ? `${validationError}: ${validationMessage}. Renovate stops the whole run with this error`
    : `the lookup fails with "${errorMessage(err)}"`;
}

async function execute({ config, dep, candidates }: VersionCheckInput): Promise<VersionCheck> {
  try {
    memCache.init();
    GlobalConfig.set({} as Parameters<typeof GlobalConfig.set>[0]);
    const options = await resolveLookupOptions(config, dep);
    const notes = [...options.notes, ...unmodelledOptionNotes(options)];
    const head = {
      versioning: options.versioning,
      versioningSource: options.versioningSource,
      options: shownOptions(options),
      notes,
      notModelled: NOT_MODELLED,
    };
    try {
      return { ...head, ...(await new Lookup(options, dep, notes).run(candidates)) };
    } catch (err) {
      const stopped = err instanceof LookupStopped ? err.message : stopReason(err);
      return { ...head, stopped, candidates: [] };
    }
  } finally {
    GlobalConfig.reset();
    memCache.reset();
  }
}

/** Runs Renovate's version filters and new-value code on `candidates`. */
export function checkVersions(
  input: VersionCheckInput,
  signal?: AbortSignal,
): Promise<VersionCheck> {
  return enqueueEngineTask(() => execute(input), signal);
}
