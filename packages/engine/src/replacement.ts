import { errorMessage } from "./errors";
import { isNonEmptyString, isNullOrUndefined, isPlainObject, isString } from "./is";
import { type LookupConfig, resolveLookupOptions } from "./lookup-options";
import { enqueueEngineTask } from "./pipeline";
import {
  compileTemplate,
  getVersioningApi,
  GlobalConfig,
  matchVersionCompatibility,
  memCache,
  restoreVersionCompatibility,
} from "./renovate-adapter";
import { managerStrategy } from "./simulate-effects";
import type { DependencyDescriptor } from "./simulate-package-rules";

/**
 * The replacement update Renovate builds from the `replacement*` options. Follows
 * upstream `lookup/utils.js`, which imports every manager; render-branch.node.test.ts
 * compares the two.
 */

export interface Replacement {
  newName: string;
  /** Absent when the dependency has no value and the options set no version. */
  newValue?: string;
}

export type ReplacementOutcome =
  | Replacement
  /** Renovate raises no replacement. */
  | { skipped: string }
  /** The lookup of the dependency fails, so it gets no update at all. */
  | { error: string };

export interface ReplacementInput {
  /** The effective config (a run's `finalConfig`). */
  config: LookupConfig;
  dep: DependencyDescriptor;
}

const REPLACEMENT_OPTIONS = [
  "replacementName",
  "replacementNameTemplate",
  "replacementVersion",
  "replacementVersionTemplate",
];

const isConfigured = (config: LookupConfig): boolean =>
  REPLACEMENT_OPTIONS.some((key) => isNonEmptyString(config[key]));

function newNameOf(config: LookupConfig): string {
  const { replacementName, replacementNameTemplate, packageName } = config;
  if (isNonEmptyString(replacementName)) {
    return replacementName;
  }
  return isNonEmptyString(replacementNameTemplate)
    ? compileTemplate(replacementNameTemplate, config)
    : String(packageName);
}

function newVersionOf(config: LookupConfig): string | undefined {
  const { replacementVersion, replacementVersionTemplate: template } = config;
  if (!isNullOrUndefined(replacementVersion)) {
    return String(replacementVersion);
  }
  return isString(template) ? compileTemplate(template, config) : undefined;
}

function newValueOf(
  config: LookupConfig,
  dep: DependencyDescriptor,
  versioning: string,
): string | null | undefined {
  const { currentValue } = dep;
  const newVersion = newVersionOf(config);
  if (!newVersion) {
    return currentValue;
  }
  const update = {
    newValue: getVersioningApi(versioning).getNewValue({
      // Upstream passes an absent value on as well.
      currentValue: currentValue as string,
      newVersion,
      rangeStrategy: managerStrategy(config, dep)?.effective ?? null,
      isReplacement: true,
    }),
  };
  restoreVersionCompatibility(config, matchVersionCompatibility(config)?.compareValue, [update]);
  return update.newValue;
}

async function compute({ config, dep }: ReplacementInput): Promise<ReplacementOutcome | undefined> {
  const options = await resolveLookupOptions(config, dep).catch(errorMessage);
  if (isString(options)) {
    // A matcher threw, e.g. for lack of conda; the simulation reports that rule.
    const { packageRules } = config;
    const rules: unknown[] = Array.isArray(packageRules) ? packageRules : [];
    return [config, ...rules].some((rule) => isPlainObject(rule) && isConfigured(rule))
      ? { skipped: `not computed: a rule could not be evaluated (${options})` }
      : undefined;
  }
  const { late, versioning } = options;
  if (!isConfigured(late) || !isNonEmptyString(late.packageName)) {
    return undefined;
  }
  if (versioning.split(":")[0] === "conda") {
    return { skipped: "not computed: this tool has no conda versioning" };
  }
  try {
    const newName = newNameOf(late);
    const newValue = newValueOf(late, dep, versioning);
    if (newValue === null) {
      return {
        skipped: `the ${versioning} versioning returned no new value, so Renovate drops it`,
      };
    }
    if (newName === late.packageName && newValue === dep.currentValue) {
      return { skipped: "the dependency already has this name and value" };
    }
    return { newName, ...(newValue === undefined ? {} : { newValue }) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** Undefined when no option for this dependency configures a replacement. */
export function resolveReplacement(
  input: ReplacementInput,
  signal?: AbortSignal,
): Promise<ReplacementOutcome | undefined> {
  return enqueueEngineTask(async () => {
    try {
      memCache.init();
      GlobalConfig.set({} as Parameters<typeof GlobalConfig.set>[0]);
      return await compute(input);
    } finally {
      GlobalConfig.reset();
      memCache.reset();
    }
  }, signal);
}
