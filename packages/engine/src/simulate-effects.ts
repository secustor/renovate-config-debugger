import { isString } from "./is";
import { jsonEqual } from "./json";
import {
  bumpPackageVersion as bumpVersionManagers,
  custom as customManagers,
  updateLockedDependency as updateLockedDependencyManagers,
} from "../data/managers.generated.json";
import { getDefaultConfig, getOptions, managerRangeStrategies } from "./renovate-adapter";
import type { DependencyDescriptor, MergeStep } from "./simulate-package-rules";

/**
 * What a simulated option value will do later, or that it does nothing. The
 * simulator stops at the per-update config; the stages after it are not run.
 */

export interface EffectiveRangeStrategy {
  /** The option's value for this update, e.g. `auto`. */
  configured: string;
  /** What the manager turns it into. */
  effective: string;
  /** Set when the manager reads a field the simulated dependency lacks. */
  note?: string;
}

type Config = Record<string, unknown>;

/** The keys the rules and the update-type block wrote. */
function writtenKeys(steps: readonly MergeStep[]): Set<string> {
  return new Set(steps.flatMap((step) => step.merged.map((entry) => entry.key)));
}

function lockfileOnly(strategy: string): string {
  return strategy === "in-range-only" ? "update-lockfile" : strategy;
}

/** The strategy Renovate's lookup would use — upstream `getRangeStrategy`. */
export function effectiveRangeStrategy(
  config: Config,
  dep: DependencyDescriptor,
): EffectiveRangeStrategy | undefined {
  const strategy = managerStrategy(config, dep);
  // Upstream `resolveRangeStrategy`: a security update must change something.
  if (!strategy || config.isVulnerabilityAlert !== true) {
    return strategy;
  }
  if (strategy.effective === "update-lockfile" && !dep.lockedVersion) {
    return {
      ...strategy,
      effective: "bump",
      note: "A security update without lockedVersion uses `bump`, because there is no lock file entry to update",
    };
  }
  return !dep.currentValue && dep.lockedVersion
    ? { ...strategy, effective: "update-lockfile" }
    : strategy;
}

/** Upstream `getRangeStrategy`, which knows nothing about security updates. */
export function managerStrategy(
  config: Config,
  dep: DependencyDescriptor,
): EffectiveRangeStrategy | undefined {
  const { manager } = dep;
  // A custom manager has no strategy of its own upstream.
  if (manager === undefined || customManagers.includes(manager)) {
    return undefined;
  }
  const configured = config.rangeStrategy;
  if (!isString(configured)) {
    return undefined;
  }
  const ask = managerRangeStrategies[manager];
  if (!ask) {
    const automatic = updateLockedDependencyManagers.includes(manager)
      ? "update-lockfile"
      : "replace";
    return { configured, effective: lockfileOnly(configured === "auto" ? automatic : configured) };
  }
  const missing = new Set<string>();
  const input = new Proxy<Config>(
    { ...config, ...dep, rangeStrategy: configured },
    {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if ((key === "currentValue" || key === "depType") && value === undefined) {
          missing.add(key);
        }
        return value;
      },
    },
  );
  const effective = lockfileOnly(ask(input));
  if (configured !== "auto" || missing.size === 0) {
    return { configured, effective };
  }
  return {
    configured,
    effective,
    note:
      `${manager} also reads ${[...missing].toSorted().join(" and ")} for this, which the simulated ` +
      "dependency leaves unset — the real strategy may differ",
  };
}

/** Options whose value only matters in a stage the simulator does not run. */
const LATER_STAGES: ReadonlyMap<string, string> = new Map([
  ["bumpVersions", "the branch update"],
  ["changelogUrl", "release notes"],
  ["minimumReleaseAge", "release timestamps"],
  ["postUpgradeTasks", "the branch update"],
  ["registryAliases", "the registry lookup"],
  ["registryUrls", "the registry lookup"],
  ["sourceDirectory", "release notes"],
  ["sourceUrl", "release notes"],
]);

/** One line for the `keys` that act in a later stage, or nothing. */
export function notModelledNote(keys: Iterable<string>): string | undefined {
  const named = [...keys].filter((key) => LATER_STAGES.has(key)).toSorted();
  if (named.length === 0) {
    return undefined;
  }
  const list = named.map((key) => `\`${key}\` (${LATER_STAGES.get(key)})`).join(", ");
  return `${list}: the value applies, but its effect was not simulated`;
}

/** What to know about the options this simulation set. */
export function effectNotes(
  config: Config,
  dep: DependencyDescriptor,
  steps: readonly MergeStep[],
): string[] {
  const written = writtenKeys(steps);
  const notes: string[] = [];
  const { manager } = dep;
  if (manager !== undefined) {
    const defaults = getDefaultConfig() as Config;
    const { bumpVersion } = config;
    if (
      bumpVersion &&
      !jsonEqual(bumpVersion, defaults.bumpVersion) &&
      !bumpVersionManagers.includes(manager)
    ) {
      notes.push(`\`bumpVersion\` has no effect for ${manager}; use \`bumpVersions\``);
    }
    for (const { name, supportedManagers } of getOptions()) {
      if (
        name !== "bumpVersion" &&
        written.has(name) &&
        config[name] !== undefined &&
        supportedManagers &&
        !supportedManagers.includes(manager)
      ) {
        notes.push(`Renovate's docs do not list ${manager} for \`${name}\``);
      }
    }
  }
  const later = notModelledNote(new Set([...written].filter((key) => config[key] !== null)));
  return later === undefined ? notes : [...notes, later];
}
