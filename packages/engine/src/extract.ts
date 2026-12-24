/**
 * Built-in manager extraction (roadmap 078): run Renovate's own
 * `extractPackageFile` over a real package file, so pins and simulations use
 * the names and values production Renovate would — not the user's guess at
 * them.
 *
 * Single-file semantics, stated honestly: each call extracts ONE file, with
 * optional support files (lockfiles, `.cargo/config.toml`, `.npmrc`) resolved
 * against renovate's fs module — the in-memory shims/fs.ts store in the
 * browser graph, the real fs under `GlobalConfig.localDir` in the golden test
 * project. Multi-file managers without an internal single-file function
 * (gradle, sbt, …) report `unsupported-manager` — the conda precedent: an
 * honest gap, not a wrong answer.
 *
 * Roadmap 063 adds the user's own `customManagers` blocks alongside: the walk
 * matches their `managerFilePatterns` too, and `extractCustomDeps` runs one
 * block over one file with the block itself as the extractor's config.
 */
import { errorMessage } from "./errors";
import {
  type CustomExtractionReport,
  explainCustomExtraction,
  extractErrorText,
} from "./extract-explain";
import { extractNpmFile, FileSkippedError, type NpmFileContent } from "./extract-npm";
import { isNullOrUndefined, isPlainObject, isString, ownValue } from "./is";
import { enqueueEngineTask } from "./pipeline";
import {
  customManagerExtractors,
  type CustomManagerType,
  getMatchingFiles,
  managerDefaultConfigs,
  type ManagerExtractFn,
  managerExtractors,
  memCache,
  type PackageDependency,
  type RepositoryExtractFn,
  withoutUrlCredentials,
  writeLocalFile,
} from "./renovate-adapter";
import { resetLocalFiles, wasLookedUp } from "./shims/fs";
import { setCurrentCollector, TraceCollector, withCollectorSuppressed } from "./trace/collector";
import { MANAGERS } from "./registries";

export interface ExtractFile {
  /** repo-relative path, e.g. `packages/app/package.json` */
  fileName: string;
  content: string;
}

/** Managers a caller adds to the browser set; see node-managers.ts. */
export interface ExtraManagers {
  /** Upstream's `extractPackageFile`, one file per call. */
  file: Readonly<Record<string, () => Promise<ManagerExtractFn>>>;
  /** Upstream's `extractAllPackageFiles`, which wins over a single-file function. */
  repository: Readonly<Record<string, () => Promise<RepositoryExtractFn>>>;
}

export interface ExtractRequest extends ExtractFile {
  /**
   * Sibling/support files some managers read during extraction. Present if
   * the caller has them, gracefully absent otherwise — no pretending a single
   * file is a repository.
   */
  supportFiles?: ExtractFile[];
  /** Manager override; defaults to the first extractable match for fileName. */
  manager?: string;
  /** What the extractor reads its options from (`registryAliases`, `npmrc`, …):
   *  see `managerExtractConfig`. Defaults to Renovate's defaults. */
  config?: Record<string, unknown>;
  extraManagers?: ExtraManagers;
  /** Which of the files a `repository` manager gets as its package files, as its
   *  file patterns would pick them. Defaults to all of them. */
  packageFiles?: readonly string[];
}

export type ExtractedDependency = PackageDependency & {
  /** Set when `registryUrls` was copied from the file, as Renovate does before a lookup. */
  registryUrlsFrom?: "file";
};

/** What one extractor read. URLs carry no credentials. */
export interface ExtractedPackageFile {
  manager: string;
  fileName: string;
  deps: ExtractedDependency[];
  /** File-level datasource default some managers set (maven). */
  datasource?: string;
  packageFileVersion?: string;
  /** The registries the file sets for all its dependencies. */
  registryUrls?: string[];
  /** Registries Renovate tries besides `registryUrls` or the datasource's default. */
  additionalRegistryUrls?: string[];
  extractedConstraints?: Record<string, string>;
  constraintsVersioning?: Record<string, string>;
  lockFiles?: string[];
  skipInstalls?: boolean;
  /** npm settings apply to the file. Their text can hold tokens, so it stays out. */
  npmrc?: "present";
  /** Top-level keys the parser does not read, so nothing in them is a dependency
   *  (npm's `pnpm-workspace.yaml` and `.yarnrc.yml` only). */
  unreadKeys?: string[];
}

export type ExtractOutcome = ExtractResult & {
  /** Custom managers only, on request. */
  explanation?: CustomExtractionReport;
  /** The `supportFiles` the manager looked up. Known in the shimmed graph only. */
  supportFilesRead?: string[];
  /** `repository` managers only: the rows that belong to the other files. Renovate
   *  lists a dependency under the file that holds its version. */
  otherFiles?: ExtractedPackageFile[];
};

type ExtractResult =
  | { ok: true; file: ExtractedPackageFile }
  | {
      ok: false;
      /** `file-skipped`: the file is malformed, so Renovate goes on without it. */
      reason: "no-manager" | "unsupported-manager" | "no-deps" | "file-skipped" | "extract-error";
      /** The managers whose file patterns matched, for honest reporting. */
      matchedManagers: string[];
      message: string;
      /** As on {@link ExtractedPackageFile}: often why there are no dependencies. */
      unreadKeys?: string[];
      /** Lock files found although there are no dependencies. Renovate still keeps
       *  such a file, so it can supersede another manager's. */
      lockFiles?: string[];
    };

/** The managers the browser engine can run — the curated 078 launch set. */
export const EXTRACTABLE_MANAGERS: readonly string[] = Object.keys(managerExtractors);

/** Upstream's `supersedesManagers` among the extractable managers: when the key
 *  extracts a file, the listed managers' results for it are dropped. */
export const SUPERSEDES_MANAGERS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  EXTRACTABLE_MANAGERS.flatMap((name) => {
    const supersedes = ownValue(MANAGERS, name)?.supersedes;
    return supersedes === undefined ? [] : [[name, supersedes]];
  }),
);

/**
 * One `customManagers[]` block, as it arrives from a RESOLVED config: data,
 * not a validated shape — the three fields the engine reads are declared, the
 * rest (matchStrings, fileFormat, the `*Template` keys) rides along untouched
 * because upstream's extractor reads them off the block itself.
 */
export interface CustomManagerInput {
  customType?: unknown;
  managerFilePatterns?: unknown;
  enabled?: unknown;
  [field: string]: unknown;
}

/** The manager label a custom block extracts under, as upstream names it. */
function customManagerName(type: CustomManagerType): string {
  return `custom.${type}`;
}

// One line to extend if upstream adds a third customType — `customManagerExtractors`
// is the ledger; this narrows the untrusted `customType` value onto its keys.
function customManagerType(block: CustomManagerInput): CustomManagerType | null {
  const type = block.customType;
  if (type === "regex" || type === "jsonata") {
    return type;
  }
  return null;
}

/** `managerFilePatterns` as `getMatchingFiles` wants it: minimatch-or-`/regex/`
 *  strings, defensively filtered — a resolved config can hold anything. */
function customFilePatterns(block: CustomManagerInput): string[] {
  const patterns = block.managerFilePatterns;
  if (!Array.isArray(patterns)) {
    return [];
  }
  return patterns.filter(isString);
}

/** Managers a repository has to switch on with `{"<manager>": {"enabled": true}}`. */
export function isManagerOffByDefault(manager: string): boolean {
  return ownValue(managerDefaultConfigs, manager)?.defaultConfig.enabled === false;
}

/**
 * Upstream's cheap path-only step: which managers' `managerFilePatterns`
 * match this path? Iterates the generated default configs (already bundled)
 * through renovate's own `getMatchingFiles`, in upstream's manager order.
 * Matches ALL managers, extractable or not — the caller decides what an
 * unmapped match means.
 */
export function matchManagersForFile(fileName: string): string[] {
  // Suppressed: getMatchingFiles logs one debug line PER PATTERN, and this
  // runs outside any engine run — those lines must not land in a
  // concurrently active run's trace.
  return withCollectorSuppressed(() => {
    const matched: string[] = [];
    for (const [manager, { defaultConfig: config }] of Object.entries(managerDefaultConfigs)) {
      const patterns = config.managerFilePatterns;
      if (!patterns || patterns.length === 0) {
        continue;
      }
      const files = getMatchingFiles({ manager, managerFilePatterns: patterns }, [fileName]);
      if (files.length > 0) {
        matched.push(manager);
      }
    }
    return matched;
  });
}

/** One path a repo walk kept, and the extractable managers that claim it —
 *  several managers legitimately claim one filename. */
export interface ExtractableMatch {
  path: string;
  /** In upstream's manager order, then the custom ones (`custom.regex`,
   *  `custom.jsonata`, deduped per path); never empty. */
  managers: string[];
  /** Indexes into `opts.customManagers` of the blocks that claim this path —
   *  which blocks the caller must run over it. Absent when none do. */
  customBlocks?: number[];
}

/** What one walk over a repository's file listing found. */
export interface ExtractableWalk {
  /** How many managers the walk ASKED: the extractable ledger minus the
   *  disabled, the unlisted (`enabledManagers`) and those left without
   *  patterns. The honest denominator for "K of N managers matched files". */
  managersConsidered: number;
  /** How many of `opts.customManagers` cleared the same bar: enabled, a
   *  supported customType, at least one file pattern. 0 when none were given. */
  customManagersConsidered: number;
  /** The claimed paths, in input order. */
  files: ExtractableMatch[];
}

export interface ExtractableWalkOptions {
  /** The resolved top-level `enabled`. `false` disables the whole repository,
   *  as in Renovate: the walk claims no files and considers no manager. */
  enabled?: boolean;
  /** The RESOLVED per-manager config from the run's `finalConfig` (defaults
   *  already merged with the user's `managerFilePatterns`/`enabled`). A given
   *  value wins over the bundled default; a pattern-less manager (kubernetes,
   *  argocd, …) claims files only through it. */
  managers?: Readonly<
    Record<string, { managerFilePatterns?: readonly string[]; enabled?: boolean }>
  >;
  /** The resolved `enabledManagers`: when non-empty only these run, as in
   *  Renovate (`custom.<type>` or the bare type name for custom managers). */
  enabledManagers?: readonly string[];
  /** The resolved config's `customManagers` blocks, in config order — the
   *  order `customBlocks` indexes into. */
  customManagers?: readonly CustomManagerInput[];
}

/** Renovate's `enabledManagers` filter: empty/absent lists everything. */
function isManagerListed(manager: string, opts?: ExtractableWalkOptions): boolean {
  const list = opts?.enabledManagers;
  return !list?.length || list.includes(manager) || list.includes(`custom.${manager}`);
}

/**
 * The repo walk's bulk form of `matchManagersForFile`: which EXTRACTABLE
 * managers claim each of these paths? One `getMatchingFiles` pass per manager
 * over the whole list — per-path calls would rebuild the manager table and the
 * per-pattern debug strings tens of thousands of times on a large tree. Input
 * order is preserved. `opts.enabled === false` short-circuits to an empty walk.
 *
 * Returns the attribution rather than the bare path list: the walk's own
 * accounting (roadmap 090's Extract phase) has to say WHICH manager claimed a
 * file, and recovering that per path afterwards is exactly the per-path scan
 * this shape exists to avoid.
 */
export function matchExtractableManagers(
  paths: readonly string[],
  opts?: ExtractableWalkOptions,
): ExtractableWalk {
  if (opts?.enabled === false) {
    return { managersConsidered: 0, customManagersConsidered: 0, files: [] };
  }
  return withCollectorSuppressed(() => {
    const all = [...paths];
    const claims = new Map<string, string[]>();
    const blockClaims = new Map<string, number[]>();
    let managersConsidered = 0;
    let customManagersConsidered = 0;
    for (const [manager, { defaultConfig: config }] of Object.entries(managerDefaultConfigs)) {
      if (!(manager in managerExtractors)) {
        continue;
      }
      // Disabled managers (azure-pipelines and pre-commit by default, unless the
      // resolved config opts in) stay out of the WALK, as in Renovate, so their
      // files never claim rows or spend the fetch cap. An explicit
      // `extractDeps({ manager })` still reaches them.
      const resolved = opts?.managers?.[manager];
      if ((resolved?.enabled ?? config.enabled) === false || !isManagerListed(manager, opts)) {
        continue;
      }
      const patterns = resolved?.managerFilePatterns ?? config.managerFilePatterns;
      if (!patterns || patterns.length === 0) {
        continue;
      }
      managersConsidered += 1;
      for (const file of getMatchingFiles({ manager, managerFilePatterns: [...patterns] }, all)) {
        const claimed = claims.get(file);
        if (claimed === undefined) {
          claims.set(file, [manager]);
        } else {
          claimed.push(manager);
        }
      }
    }
    // The user's own managers, after the built-ins so each path's list stays
    // upstream-order-then-custom. Same one-pass-per-manager shape.
    for (const [index, block] of (opts?.customManagers ?? []).entries()) {
      const type = customManagerType(block);
      if (type === null || block.enabled === false) {
        continue;
      }
      const patterns = customFilePatterns(block);
      if (patterns.length === 0) {
        continue;
      }
      if (!isManagerListed(type, opts)) {
        continue;
      }
      customManagersConsidered += 1;
      const manager = customManagerName(type);
      for (const file of getMatchingFiles({ manager, managerFilePatterns: patterns }, all)) {
        const claimed = claims.get(file);
        if (claimed === undefined) {
          claims.set(file, [manager]);
        } else if (!claimed.includes(manager)) {
          // One label per custom TYPE per path — two regex blocks claiming one
          // file are two entries in `customBlocks`, not two `custom.regex`.
          claimed.push(manager);
        }
        const blocks = blockClaims.get(file);
        if (blocks === undefined) {
          blockClaims.set(file, [index]);
        } else {
          blocks.push(index);
        }
      }
    }
    const files: ExtractableMatch[] = [];
    for (const path of paths) {
      const managers = claims.get(path);
      if (managers !== undefined) {
        const blocks = blockClaims.get(path);
        files.push({ path, managers, ...(blocks === undefined ? {} : { customBlocks: blocks }) });
      }
    }
    return { managersConsidered, customManagersConsidered, files };
  });
}

/**
 * Upstream's one post-extract step worth replicating (`massageDepNames` in
 * workers/repository/extract/manager-files.js): `packageName` → `depName`
 * when `depName` is unset.
 */
function massageDepNames(deps: PackageDependency[]): void {
  for (const dep of deps) {
    if (dep.packageName && !dep.depName) {
      dep.depName = dep.packageName;
    }
  }
}

/** `value` with the credentials taken out of every URL in it, however deep. */
function withoutCredentials<T>(value: T): T;
function withoutCredentials(value: unknown): unknown {
  if (isString(value)) {
    return withoutUrlCredentials(value);
  }
  if (Array.isArray(value)) {
    return value.map((entry: unknown) => withoutCredentials(entry));
  }
  return isPlainObject(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, withoutCredentials(entry)]),
      )
    : value;
}

/** Upstream merges the file's fields under each dependency's before a lookup, so
 *  any own `registryUrls` wins, an explicit null included. */
function withFileRegistries(
  dep: PackageDependency,
  registryUrls: readonly string[],
): ExtractedDependency {
  return registryUrls.length === 0 || Object.hasOwn(dep, "registryUrls")
    ? dep
    : { ...dep, registryUrls: [...registryUrls], registryUrlsFrom: "file" };
}

/** The entries that say something: no undefined, null, empty list or empty object. */
function stated<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) =>
        !isNullOrUndefined(value) && (typeof value !== "object" || Object.keys(value).length > 0),
    ),
  ) as Partial<T>;
}

/** The success shape both extraction paths return, massaged as upstream does. */
function extractedFile(
  manager: string,
  fileName: string,
  result: NpmFileContent,
): ExtractedPackageFile {
  massageDepNames(result.deps);
  return withoutCredentials({
    manager,
    fileName,
    deps: result.deps.map((dep) => withFileRegistries(dep, result.registryUrls ?? [])),
    ...stated({
      datasource: result.datasource,
      packageFileVersion: result.packageFileVersion,
      registryUrls: result.registryUrls,
      additionalRegistryUrls: result.additionalRegistryUrls,
      extractedConstraints: result.extractedConstraints,
      constraintsVersioning: result.constraintsVersioning,
      lockFiles: result.lockFiles,
      skipInstalls: result.skipInstalls ?? undefined,
      npmrc: result.npmrc === undefined ? undefined : ("present" as const),
      unreadKeys: result.unreadKeys,
    }),
  });
}

/**
 * A fresh store and a fresh memory cache per extraction: github-actions
 * memoizes a lockfile-read PROMISE under a fixed cache key, so a stale cache
 * would let one extraction see another's files. Seeds through upstream's own
 * `writeLocalFile`, the door every manager reads back through.
 */
async function withSeededFiles<T>(
  files: readonly ExtractFile[],
  run: () => Promise<T>,
): Promise<T> {
  resetLocalFiles();
  memCache.init();
  try {
    for (const file of files) {
      await writeLocalFile(file.fileName, file.content);
    }
    return await run();
  } finally {
    memCache.reset();
    resetLocalFiles();
  }
}

/**
 * Queued like `runPipeline`/`simulatePackageRules`: extraction touches the
 * same module-level renovate state (memCache, the fs store, the logger's
 * collector), so it must never overlap another engine task — an unqueued
 * extraction finishing mid-run would leave the run's memCache disabled, and
 * two overlapping discoveries would wipe each other's file store.
 */
export function extractDeps(
  request: ExtractRequest,
  signal?: AbortSignal,
): Promise<ExtractOutcome> {
  return enqueueEngineTask(() => runExtract(request), signal);
}

/** Renovate's default; the npm manager turns the null into a yes or no. */
const EXTRACT_CONFIG = { skipInstalls: null };

async function runExtract(request: ExtractRequest): Promise<ExtractOutcome> {
  // Lazy: the full-manager scan only runs when the outcome needs it — manager
  // selection, or the honest matched-list on a failure report. An explicit
  // `request.manager` success path skips it entirely.
  let matchedCache: string[] | null = null;
  const matched = (): string[] => (matchedCache ??= matchManagersForFile(request.fileName));
  const extra = request.extraManagers;
  // Own-key only: a caller-supplied `constructor`/`__proto__` must report "not
  // supported" rather than reach a prototype member and throw.
  const repositoryExtractorOf = (name: string) => ownValue(extra?.repository ?? {}, name);
  const extractorOf = (name: string) =>
    ownValue(extra?.file ?? {}, name) ?? ownValue(managerExtractors, name);
  const manager =
    request.manager ?? matched().find((m) => repositoryExtractorOf(m) ?? extractorOf(m));
  if (manager === undefined) {
    return matched().length === 0
      ? {
          ok: false,
          reason: "no-manager",
          matchedManagers: matched(),
          message: `no manager's file patterns match ${request.fileName}`,
        }
      : {
          ok: false,
          reason: "unsupported-manager",
          matchedManagers: matched(),
          message:
            `${request.fileName} matches ${matched().join(", ")} — ` +
            "not supported in the browser engine",
        };
  }
  const loadRepositoryExtractor = repositoryExtractorOf(manager);
  const loadExtractor = extractorOf(manager);
  if (loadRepositoryExtractor === undefined && loadExtractor === undefined) {
    return {
      ok: false,
      reason: "unsupported-manager",
      matchedManagers: matched(),
      message: `${manager} is not supported in the browser engine`,
    };
  }

  const files = [
    { fileName: request.fileName, content: request.content },
    ...(request.supportFiles ?? []),
  ];
  const config = request.config ?? EXTRACT_CONFIG;
  let supportFilesRead: string[] = [];
  let otherFiles: ExtractedPackageFile[] = [];
  const extractFile = async (): Promise<NpmFileContent | null> => {
    if (loadRepositoryExtractor !== undefined) {
      const extractAll = await loadRepositoryExtractor();
      // Sorted, as upstream's `getMatchingFiles` returns them.
      const names = request.packageFiles ?? files.map(({ fileName }) => fileName);
      const all = (await extractAll(config, names.toSorted())) ?? [];
      otherFiles = all
        .filter(({ packageFile, deps }) => packageFile !== request.fileName && deps.length > 0)
        .map((file) => extractedFile(manager, file.packageFile, file));
      return all.find(({ packageFile }) => packageFile === request.fileName) ?? null;
    }
    const extract = manager === "npm" ? extractNpmFile : await loadExtractor?.();
    return (await extract?.(request.content, request.fileName, config)) ?? null;
  };
  try {
    const outcome = await withSeededFiles<ExtractOutcome>(files, async () => {
      const result = await extractFile();
      supportFilesRead = files
        .slice(1)
        .map(({ fileName }) => fileName)
        .filter(wasLookedUp);
      if (!result || !Array.isArray(result.deps) || result.deps.length === 0) {
        const unreadKeys = result?.unreadKeys ?? [];
        return {
          ok: false,
          reason: "no-deps",
          matchedManagers: matched(),
          message:
            `${manager} found no dependencies in ${request.fileName}` +
            (unreadKeys.length === 0
              ? ""
              : ` — it does not read these top-level keys: ${unreadKeys.join(", ")}`) +
            (otherFiles.length === 0
              ? ""
              : `; it lists some under ${otherFiles.map(({ fileName }) => fileName).join(", ")}`),
          ...stated({ unreadKeys, lockFiles: result?.lockFiles }),
        };
      }
      return { ok: true, file: extractedFile(manager, request.fileName, result) };
    });
    return { ...outcome, ...stated({ supportFilesRead, otherFiles }) };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof FileSkippedError ? "file-skipped" : "extract-error",
      matchedManagers: matched(),
      message: withoutUrlCredentials(errorMessage(err)),
    };
  }
}

export interface ExtractCustomRequest extends ExtractFile {
  /** The `customManagers[]` block to run: it IS the extractor's config —
   *  matchStrings, fileFormat and the `*Template` fields are read off it. */
  block: CustomManagerInput;
  /** Also report what each matchString did. Costs a second pass over the file. */
  explain?: boolean;
}

/**
 * `extractDeps` for ONE custom-manager block. Queued on the same engine lane
 * for the same reason: extraction touches module-level renovate state.
 * The caller decides which blocks claim the file (`matchExtractableManagers`);
 * this runs the one it is handed, patterns and all, and never re-matches.
 */
export function extractCustomDeps(
  request: ExtractCustomRequest,
  signal?: AbortSignal,
): Promise<ExtractOutcome> {
  return enqueueEngineTask(() => runCustomExtract(request), signal);
}

async function runCustomExtract(request: ExtractCustomRequest): Promise<ExtractOutcome> {
  if (!request.explain) {
    return runCustomBlock(request);
  }
  // The engine queue runs one task at a time, so no pipeline run can lose its collector.
  const collector = new TraceCollector(undefined, undefined, true);
  setCurrentCollector(collector);
  let outcome: ExtractOutcome;
  try {
    outcome = await runCustomBlock(request);
  } finally {
    setCurrentCollector(null);
  }
  const { block, content } = request;
  const explanation = explainCustomExtraction(block, content, collector.events);
  return withoutCredentials({ ...outcome, explanation });
}

async function runCustomBlock(request: ExtractCustomRequest): Promise<ExtractOutcome> {
  const type = customManagerType(request.block);
  if (type === null) {
    const raw = request.block.customType;
    return {
      ok: false,
      reason: "unsupported-manager",
      matchedManagers: [],
      message: isString(raw)
        ? `customType "${raw}" is not a custom manager this engine can run`
        : "custom manager block has no customType",
    };
  }
  const manager = customManagerName(type);
  const files = [{ fileName: request.fileName, content: request.content }];
  try {
    return await withSeededFiles<ExtractOutcome>(files, async () => {
      const extract = customManagerExtractors[type];
      // The block itself is the config — that is the whole point of a custom
      // manager. A bad matchStrings pattern THROWS; the catch below owns it.
      const result = await extract(request.content, request.fileName, request.block);
      if (!result || !Array.isArray(result.deps) || result.deps.length === 0) {
        return {
          ok: false,
          reason: "no-deps",
          matchedManagers: [manager],
          message: `${manager} found no dependencies in ${request.fileName}`,
        };
      }
      return { ok: true, file: extractedFile(manager, request.fileName, result) };
    });
  } catch (err) {
    return {
      ok: false,
      reason: "extract-error",
      matchedManagers: [manager],
      message: withoutUrlCredentials(extractErrorText(err)),
    };
  }
}
