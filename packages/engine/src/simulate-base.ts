import { isNullOrUndefined, isPlainObject, isString, ownValue } from "./is";
import { jsonEqual } from "./json";
import { managerScoped } from "../data/options.generated.json";
import {
  applyDatasourceDefaultConfig,
  getDefaultConfig,
  getManagerConfig,
  getManagerNames,
} from "./renovate-adapter";
import { DATASOURCES } from "./registries";

type Config = Record<string, unknown>;

/** One merge Renovate makes before it evaluates any rule. */
export interface ConfigLayer {
  source: "manager" | "datasource";
  /** The manager or datasource, e.g. `npm`. */
  name: string;
  /** What the merge set or changed; `packageRules` it appends are not listed. */
  merged: { key: string; before?: unknown; after?: unknown }[];
  /** The keys of `merged` the config itself set, as opposed to Renovate's
   *  defaults for that manager or datasource. */
  authored: string[];
}

export interface BaseConfig {
  /** The input of the first pass over the rules. */
  config: Config;
  layers: ConfigLayer[];
  /** Fields that describe the update, not a setting. */
  synthetic: Config;
  notes: string[];
}

/** Read from the manager's config after the last rule, so neither a rule nor an
 *  update-type block can set them (upstream `applyManagerScopedOptions`). */
export const MANAGER_SCOPED_OPTIONS: readonly string[] = managerScoped;

/** Merged for every update of the manager, and never what a reader asks about. */
const UNREPORTED_KEYS: ReadonlySet<string> = new Set([
  "manager",
  "managerFilePatterns",
  "packageRules",
]);

function changes(before: Config, after: Config): ConfigLayer["merged"] {
  return Object.keys(after).flatMap((key) =>
    UNREPORTED_KEYS.has(key) || jsonEqual(before[key], after[key])
      ? []
      : [{ key, ...(key in before ? { before: before[key] } : {}), after: after[key] }],
  );
}

/** Upstream `getDefaultVersioning`; every `custom.<name>` shares one default. */
export function defaultVersioning(datasource: unknown): string | undefined {
  if (!isString(datasource)) {
    return undefined;
  }
  const name = datasource.startsWith("custom.") ? "custom" : datasource;
  return ownValue(DATASOURCES, name)?.defaultVersioning;
}

/** `parentDir` and `packageFileDir`, which upstream derives for templates. */
function pathFields({ packageFile }: Config): Config {
  if (!isString(packageFile)) {
    return {};
  }
  const directories = packageFile.split("/").slice(0, -1);
  return { parentDir: directories.at(-1) ?? "", packageFileDir: directories.join("/") };
}

/** Upstream `isMultiBaseBranch`. */
export function isMultiBaseBranch({ baseBranchPatterns: patterns }: Config): boolean {
  const first: unknown = Array.isArray(patterns) ? patterns[0] : undefined;
  return (
    Array.isArray(patterns) && (patterns.length > 1 || (isString(first) && first.startsWith("/")))
  );
}

/** Upstream `getBaseBranchConfig`: with several base branches, each has its own
 *  branch prefix. */
function branchPrefixFor(config: Config, { baseBranch }: Config): Config {
  return isMultiBaseBranch(config) && isString(baseBranch) && isString(config.branchPrefix)
    ? { branchPrefix: `${config.branchPrefix}${baseBranch}-` }
    : {};
}

function forceOf(config: Config): Config {
  return isPlainObject(config.force) ? config.force : {};
}

export function ruleCount(block: Config): number {
  return Array.isArray(block.packageRules) ? block.packageRules.length : 0;
}

/**
 * What upstream `flattenUpdates` hands to the first pass over the rules: the
 * config, the manager's block, the update's own fields, the datasource's
 * defaults. Lock file maintenance has no datasource, so it skips the last one.
 */
export function baseConfig(resolved: Config, depFields: Config): BaseConfig {
  const prefix = branchPrefixFor(resolved, depFields);
  const input = { ...resolved, ...prefix };
  const names = getManagerNames();
  const manager =
    isString(depFields.manager) && names.includes(depFields.manager)
      ? depFields.manager
      : undefined;
  const layers: ConfigLayer[] = [];
  const notes: string[] = [];
  let config: Config = { ...input };
  let categories: Config = {};

  if (manager === undefined) {
    for (const name of names) {
      delete config[name];
    }
  } else {
    config = getManagerConfig(input, manager);
    categories = config.categories === undefined ? {} : { categories: config.categories };
    const block = isPlainObject(input[manager]) ? input[manager] : {};
    const defaultBlock = (getDefaultConfig() as Config)[manager];
    const defaults = isPlainObject(defaultBlock) ? defaultBlock : {};
    const merged = changes({ ...input, ...forceOf(input), ...categories }, config);
    const authored = merged
      .map(({ key }) => key)
      .filter((key) => !jsonEqual(block[key], defaults[key]));
    if (merged.length > 0) {
      layers.push({ source: "manager", name: manager, merged, authored });
    }
    if (authored.length > 0) {
      notes.push(
        `Renovate merges the \`${manager}\` block into the config before it evaluates the rules; ` +
          `your block set ${authored.map((key) => `\`${key}\``).join(", ")}`,
      );
    }
    const added = ruleCount(block);
    if (added > 0) {
      const total = ruleCount(config);
      notes.push(
        `packageRules ${added === 1 ? `[${total - 1}] comes` : `[${total - added}] to [${total - 1}] come`} from the ` +
          `\`${manager}\` block${added === ruleCount(defaults) ? " of Renovate's defaults" : ""}; ` +
          "Renovate appends them after all other rules",
      );
    }
  }

  config = { ...config, ...pathFields(depFields), ...depFields, ...forceOf(input) };
  let versioning: Config = {};
  if (depFields.updateType !== "lockFileMaintenance") {
    const fallback = defaultVersioning(config.datasource);
    if (isNullOrUndefined(config.versioning)) {
      versioning = fallback === undefined ? {} : { versioning: fallback };
      config = { ...config, ...versioning };
    }
    const after = applyDatasourceDefaultConfig(config);
    const merged = after === config ? [] : changes(config, after);
    if (merged.length > 0) {
      layers.push({ source: "datasource", name: String(config.datasource), merged, authored: [] });
    }
    config = after;
  }
  return {
    config,
    layers,
    synthetic: {
      ...prefix,
      manager,
      ...categories,
      ...pathFields(depFields),
      ...versioning,
      ...depFields,
    },
    notes,
  };
}
