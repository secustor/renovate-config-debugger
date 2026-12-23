import type { CustomManagerInput } from "./extract";
import { isPlainObject, isString, isStringArray } from "./is";
import {
  filterIgnoredFiles,
  getIncludedFiles,
  getManagerConfig,
  getMatchingFiles,
  managerDefaultConfigs,
  mergeChildConfig,
} from "./renovate-adapter";
import { withCollectorSuppressed } from "./trace/collector";

/**
 * Which managers of a RESOLVED config Renovate runs over one path, and why it
 * leaves the others out: upstream's `extractAllDependencies` for a single file.
 */

type ResolvedConfig = Readonly<Record<string, unknown>>;

export type NotRunReason =
  | "repository-disabled"
  | "manager-disabled"
  | "not-in-enabledManagers"
  | "path-filtered"
  | "no-pattern-match"
  | "unknown-customType";

export interface FileSelection {
  /** Whether `ignorePaths` and `includePaths` let the file through. */
  selected: boolean;
  ignoredBy: string[];
  /** The matching `includePaths`; when the option is empty it lets every file through. */
  includedBy: string[];
}

export interface ManagerClaim {
  /** `custom.<customType>` for a custom manager. */
  manager: string;
  /** Index into the config's `customManagers`. */
  customManager?: number;
  /** The `managerFilePatterns` that match the path. */
  matchedPatterns: string[];
  /** Every reason Renovate does not run it on this file; empty when it does. */
  notRunBecause: NotRunReason[];
}

export interface ExtractionPlan {
  fileSelection: FileSelection;
  /** The built-in managers whose patterns match, then every `customManagers` block. */
  claims: ManagerClaim[];
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(isString) : [];
}

function selectFile(fileName: string, config: ResolvedConfig): FileSelection {
  const includePaths = stringsOf(config.includePaths);
  const ignoredBy = stringsOf(config.ignorePaths).filter(
    (path) => filterIgnoredFiles([fileName], [path]).length === 0,
  );
  const includedBy = includePaths.filter((path) => getIncludedFiles([fileName], [path]).length > 0);
  return {
    selected: ignoredBy.length === 0 && (includePaths.length === 0 || includedBy.length > 0),
    ignoredBy,
    includedBy,
  };
}

function matchingPatterns(fileName: string, manager: string, patterns: unknown): string[] {
  return stringsOf(patterns).filter(
    (pattern) =>
      getMatchingFiles({ manager, managerFilePatterns: [pattern] }, [fileName]).length > 0,
  );
}

/** The config Renovate hands the extractor: the repository's, then the
 *  manager's, then the custom block's. `manager` is the bare name. */
export function managerExtractConfig(
  config: ResolvedConfig,
  manager: string,
  block?: CustomManagerInput,
): Record<string, unknown> {
  // Suppressed: the merge logs both of its inputs, once per option.
  return withCollectorSuppressed(() => {
    const own = getManagerConfig(config, manager);
    return block === undefined ? own : mergeChildConfig(own, block);
  });
}

function claimOf(
  fileName: string,
  config: ResolvedConfig,
  manager: string,
  block?: { index: number; value: CustomManagerInput },
): ManagerClaim {
  const own = config[manager];
  const patterns = block
    ? block.value.managerFilePatterns
    : isPlainObject(own) && own.managerFilePatterns;
  const matchedPatterns = matchingPatterns(fileName, manager, patterns);
  const because: NotRunReason[] = [];
  if (config.enabled === false) {
    because.push("repository-disabled");
  }
  if (matchedPatterns.length === 0) {
    because.push("no-pattern-match");
  }
  const listed = stringsOf(config.enabledManagers);
  if (listed.length > 0 && !listed.includes(manager) && !listed.includes(`custom.${manager}`)) {
    because.push("not-in-enabledManagers");
  }
  const merged = managerExtractConfig(config, manager, block?.value);
  if (merged.enabled === false && config.enabled !== false) {
    because.push("manager-disabled");
  }
  if (!selectFile(fileName, merged).selected) {
    because.push("path-filtered");
  }
  return {
    manager: block ? `custom.${manager}` : manager,
    ...(block ? { customManager: block.index } : {}),
    matchedPatterns,
    notRunBecause: because,
  };
}

/** One built-in manager's claim, whether or not its patterns match. */
export function planManager(
  fileName: string,
  config: ResolvedConfig,
  manager: string,
): ManagerClaim {
  return withCollectorSuppressed(() => claimOf(fileName, config, manager));
}

export function planExtraction(fileName: string, config: ResolvedConfig): ExtractionPlan {
  return withCollectorSuppressed(() => {
    const claims: ManagerClaim[] = [];
    for (const manager of Object.keys(managerDefaultConfigs)) {
      const own = config[manager];
      // Patterns first: they are cheap, and merging the config per manager is not.
      if (
        isPlainObject(own) &&
        matchingPatterns(fileName, manager, own.managerFilePatterns).length > 0
      ) {
        claims.push(claimOf(fileName, config, manager));
      }
    }
    const blocks: unknown[] = Array.isArray(config.customManagers) ? config.customManagers : [];
    for (const [index, value] of blocks.entries()) {
      if (!isPlainObject(value)) {
        continue;
      }
      const type = value.customType;
      claims.push(
        type === "regex" || type === "jsonata"
          ? claimOf(fileName, config, type, { index, value })
          : {
              manager: `custom.${isString(type) ? type : "(none)"}`,
              customManager: index,
              matchedPatterns: isStringArray(value.managerFilePatterns)
                ? matchingPatterns(fileName, "custom", value.managerFilePatterns)
                : [],
              notRunBecause: ["unknown-customType"],
            },
      );
    }
    return { fileSelection: selectFile(fileName, config), claims };
  });
}
