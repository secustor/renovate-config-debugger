/**
 * Ambient declarations for renovate/dist deep imports that ship without .d.ts.
 * Structural types only — kept intentionally minimal; the golden tests are the
 * real behavioral contract.
 */

type RenovateConfig = Record<string, unknown>;

declare module "renovate/dist/config/parse.js" {
  export function parseFileConfig(
    fileName: string,
    fileContents: string,
  ):
    | { success: true; parsedContents: unknown }
    | { success: false; validationError: string; validationMessage: string };
}

declare module "renovate/dist/config/migration.js" {
  export function migrateConfig(
    config: RenovateConfig,
    parentKey?: string,
  ): { isMigrated: boolean; migratedConfig: RenovateConfig };
}

declare module "renovate/dist/config/massage.js" {
  export function massageConfig(config: RenovateConfig): RenovateConfig;
}

declare module "renovate/dist/config/migrations/migrations-service.js" {
  /** One migration instance. `run` mutates the shared migratedConfig. */
  export interface Migration {
    readonly propertyName: string | RegExp;
    readonly deprecated?: boolean;
    /** Present on RenamePropertyMigration — the key the value moves to. */
    readonly newPropertyName?: string;
    run(value: unknown, key: string, parentKey?: string): void;
  }
  // Renovate ships this as a class with only static members; modelled here as
  // a namespace so callers get the same `MigrationsService.getMigrations(...)`
  // access without an extraneous-class lint warning.
  export namespace MigrationsService {
    const removedProperties: ReadonlySet<string>;
    const renamedProperties: ReadonlyMap<string, string>;
    function run(originalConfig: RenovateConfig, parentKey?: string): RenovateConfig;
    function getMigrations(
      originalConfig: RenovateConfig,
      migratedConfig: RenovateConfig,
    ): Migration[];
    function getMigration(migrations: Migration[], key: string): Migration | undefined;
    function isMigrated(originalConfig: RenovateConfig, migratedConfig: RenovateConfig): boolean;
  }
}

declare module "renovate/dist/util/regex.js" {
  export function regEx(pattern: string | RegExp, flags?: string, useCache?: boolean): RegExp;
}

declare module "renovate/dist/util/clone.js" {
  export function clone<T>(input: T): T;
}

declare module "renovate/dist/config/validation.js" {
  export interface ValidationMessage {
    topic: string;
    message: string;
  }
  export function validateConfig(
    configType: "global" | "inherit" | "repo",
    config: RenovateConfig,
    isPreset?: boolean,
    parentPath?: string,
  ): Promise<{ errors: ValidationMessage[]; warnings: ValidationMessage[] }>;
}

declare module "renovate/dist/config/presets/index.js" {
  export function resolveConfigPresets(
    inputConfig: RenovateConfig,
    baseConfig?: RenovateConfig,
    ignorePresets?: string[],
    existingPresets?: string[],
    mergeInternalPresets?: boolean,
  ): Promise<{
    config: RenovateConfig;
    visitedPresets: { merged: string[]; unmerged: string[] };
  }>;
}

declare module "renovate/dist/config/presets/parse.js" {
  export interface ParsedPreset {
    presetSource: string;
    repo?: string;
    presetPath?: string;
    presetName?: string;
    tag?: string;
    params?: string[];
    rawParams?: string;
  }
  /** Throws on syntactically invalid preset strings. */
  export function parsePreset(input: string): ParsedPreset;
}

declare module "renovate/dist/config/presets/internal/index.js" {
  /** Renovate's own bundled presets, keyed by `repo` (the part before the `:`)
   *  and `presetName`. Synchronous — internal presets are data in `dist`, not
   *  a fetch. `undefined` when the pair names no bundled preset. */
  export function getPreset(config: {
    repo?: string;
    presetName?: string;
  }): RenovateConfig | undefined;
  /** The table those presets live in, keyed by group then preset name. These
   *  are the very objects `getPreset` hands out — `config/presets/index.js`
   *  MUTATES them (see trace/description-provenance.ts), so treat as read-only
   *  and never assume a body is still what its author wrote. */
  export const groups: Record<string, Record<string, RenovateConfig>>;
}

declare module "renovate/dist/config/presets/util.js" {
  export const PRESET_DEP_NOT_FOUND: string;
  export const PRESET_INVALID: string;
  export const PRESET_INVALID_JSON: string;
  export const PRESET_NOT_FOUND: string;
  export const PRESET_PROHIBITED_SUBPRESET: string;
  export const PRESET_RENOVATE_CONFIG_NOT_FOUND: string;
  export function fetchPreset(opts: {
    repo: string;
    filePreset: string;
    presetPath?: string;
    endpoint: string;
    tag?: string;
    fetch: (
      repo: string,
      fileName: string,
      endpoint: string,
      tag?: string,
    ) => Promise<Record<string, unknown> | null>;
  }): Promise<Record<string, unknown> | null>;
  export function parsePreset(content: string, fileName: string): Record<string, unknown>;
}

declare module "renovate/dist/config/inherit.js" {
  // Renovate ships this as a class with only static members; modelled here as
  // a namespace so callers get the same `InheritConfig.set(...)` access
  // without an extraneous-class lint warning.
  export namespace InheritConfig {
    const OPTIONS: readonly string[];
    function get(key: string): unknown;
    /** Captures the inherit-supported options into module state and RETURNS the config with them stripped. */
    function set(config: RenovateConfig): RenovateConfig;
    function reset(): void;
  }
}

declare module "renovate/dist/util/package-rules/matchers.js" {
  /**
   * One instantiated matcher from Renovate's registry. `matches` returns
   * null/undefined when its clause is absent from the rule, otherwise whether
   * the input satisfies the clause (JsonataMatcher is async — always await).
   */
  export interface PackageRuleMatcher {
    matches(
      inputConfig: Record<string, unknown>,
      packageRule: Record<string, unknown>,
    ): boolean | null | undefined | Promise<boolean | null | undefined>;
  }
  /** The 18 matchers, in evaluation order. */
  const matchers: readonly PackageRuleMatcher[];
  export default matchers;
}

declare module "renovate/dist/config/index.js" {
  export function applyDatasourceDefaultConfig(config: RenovateConfig): RenovateConfig;
  /** Drops the options of the stages before `stage`. */
  export function filterConfig(config: RenovateConfig, stage: "branch"): RenovateConfig;
  export function getManagerConfig(config: RenovateConfig, manager: string): RenovateConfig;
}

declare module "renovate/dist/config/modules-data.js" {
  export function getManagerNames(): string[];
}

declare module "renovate/dist/modules/datasource/common.js" {
  export function getDefaultVersioning(datasource: string | undefined): string;
}

declare module "renovate/dist/util/package-rules/index.js" {
  export function applyPackageRules(
    inputConfig: RenovateConfig,
    stageName?: string,
  ): Promise<RenovateConfig>;
}

declare module "renovate/dist/util/template/index.js" {
  export const allowedFields: Record<string, string>;
  export const exposedConfigOptions: readonly string[];
  export function compile(template: string, input: RenovateConfig, filterFields?: boolean): string;
}

declare module "renovate/dist/modules/manager/index.js" {
  export const allManagersList: readonly string[];
  export function get(manager: string, name: string): unknown;
  export function getRangeStrategy(config: RenovateConfig): string | null;
}

declare module "renovate/dist/modules/manager/cargo/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/circleci/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/composer/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/conan/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/gleam/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/julia/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/mix/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/nix/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/npm/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/paket/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/pep621/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/puppet/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/modules/manager/swift/range.js" {
  export function getRangeStrategy(config: RenovateConfig): string;
}

declare module "renovate/dist/util/url.js" {
  export function parseUrl(url: string | undefined | null): URL | null;
  export function withoutUrlCredentials(text: string): string;
}

declare module "renovate/dist/workers/repository/updates/branch-name.js" {
  /** Writes `branchName`, `groupName` and `groupSlug` onto its argument. */
  export function generateBranchName(update: Record<string, unknown>): void;
}

declare module "renovate/dist/workers/repository/updates/generate.js" {
  export interface BranchConfig extends RenovateConfig {
    commitMessage: string;
    prTitle: string;
    upgrades: RenovateConfig[];
  }
  /** Writes onto the upgrades it is given. */
  export function generateBranchConfig(upgrades: RenovateConfig[]): BranchConfig;
}

declare module "renovate/dist/workers/repository/model/commit-body.js" {
  export function compileCommitBody(
    config: RenovateConfig,
    message: string,
    context: RenovateConfig,
  ): string;
}

declare module "renovate/dist/workers/repository/update/pr/body/updates-table.js" {
  export function getPrUpdatesTable(config: RenovateConfig): string;
}

declare module "renovate/dist/workers/repository/updates/branchify.js" {
  import type { BranchConfig } from "renovate/dist/workers/repository/updates/generate.js";
  export function branchifyUpgrades(
    config: RenovateConfig,
    packageFiles: Record<string, RenovateConfig[]>,
  ): Promise<{ branches: BranchConfig[] }>;
}

declare module "renovate/dist/workers/repository/updates/flatten.js" {
  export function sanitizeDepName(depName: string): string;
  export function flattenUpdates(
    config: RenovateConfig,
    packageFiles: Record<string, Record<string, unknown>[]>,
  ): Promise<RenovateConfig[]>;
}

declare module "renovate/dist/modules/versioning/index.js" {
  export const defaultVersioning: { id: string };
  /**
   * The subset of Renovate's VersioningApi the engine reads. `getMajor`/
   * `getMinor` return null when the input isn't a version the scheme can parse.
   */
  export interface VersioningApi {
    isValid(input: string): boolean;
    isVersion(input: string | undefined | null): boolean;
    isSingleVersion(input: string): boolean;
    isCompatible(version: string, current?: string): boolean;
    isBreaking?(current: string, version: string): boolean;
    equals(version: string, other: string): boolean;
    isGreaterThan(version: string, other: string): boolean;
    matches(version: string, range: string): boolean;
    sortVersions(version: string, other: string): number;
    getMajor(version: string): number | null;
    getMinor(version: string): number | null;
    getPatch(version: string): number | null;
    getPinnedValue?(newVersion: string): string;
    /** docker only: the version without the tag's suffix. */
    valueToVersion?(value: string): string;
    getNewValue(config: {
      currentValue: string;
      rangeStrategy: string | null;
      currentVersion?: string;
      newVersion: string;
      allVersions?: ReadonlySet<string>;
      isReplacement?: boolean;
    }): string | null;
    isSame?(type: "major" | "minor" | "patch", a: string, b: string): boolean;
  }
  /** Looks up a versioning scheme by name; defaults to semver-coerced when
   *  omitted/null. Throws for an unregistered name, same as upstream. */
  export function get(versioning?: string | null): VersioningApi;
}

declare module "renovate/dist/workers/repository/process/lookup/update-type.js" {
  import type { VersioningApi } from "renovate/dist/modules/versioning/index.js";
  /**
   * Upstream's own major/minor/patch bucketing. Only ever returns one of these
   * three — rollback/pin/digest/bump/replacement are decided elsewhere.
   */
  export function classifyRelease(
    versioningApi: VersioningApi,
    currentVersion: string,
    newVersion: string,
  ): "major" | "minor" | "patch";
}

declare module "renovate/dist/workers/repository/process/lookup/bucket.js" {
  import type { VersioningApi } from "renovate/dist/modules/versioning/index.js";
  /** Releases in one bucket compete for one update; null when there is no major. */
  export function getBucket(
    config: RenovateConfig,
    currentVersion: string,
    newVersion: string,
    versioningApi: VersioningApi,
  ): string | null;
}

declare module "renovate/dist/workers/repository/process/lookup/current.js" {
  import type { VersioningApi } from "renovate/dist/modules/versioning/index.js";
  import type { LookupRelease } from "renovate/dist/workers/repository/process/lookup/filter.js";
  export function resolveCurrentVersion(
    compareValue: string | undefined,
    lockedVersion: string | undefined,
    versioningApi: VersioningApi,
    rangeStrategy: string | null,
    latestVersion: string | undefined,
    releases: readonly LookupRelease[],
  ): string | undefined;
}

declare module "renovate/dist/workers/repository/process/lookup/filter.js" {
  import type { VersioningApi } from "renovate/dist/modules/versioning/index.js";
  export interface LookupRelease {
    version: string;
  }
  /** Throws `config-validation` for an `allowedVersions` it cannot parse. */
  export function filterVersions<T extends LookupRelease>(
    config: RenovateConfig,
    currentVersion: string,
    latestVersion: string | undefined,
    releases: readonly T[],
    versioningApi: VersioningApi,
  ): T[];
}

declare module "renovate/dist/workers/repository/process/lookup/version-compatibility.js" {
  export function matchVersionCompatibility(
    config: RenovateConfig,
  ): { compareValue: string | undefined; currentCompatibility: string | undefined } | null;
  export function restoreVersionCompatibility(
    config: RenovateConfig,
    compareValue: string | undefined,
    updates: { newValue?: string | null }[],
  ): void;
}

declare module "renovate/dist/workers/repository/process/lookup/utils.js" {
  export function determineNewReplacementName(config: RenovateConfig): string;
  export function determineNewReplacementValue(config: RenovateConfig): string | null;
}

declare module "renovate/dist/workers/repository/process/fetch.js" {
  export function fetchUpdates(
    config: RenovateConfig,
    packageFiles: Record<string, Record<string, unknown>[]>,
  ): Promise<void>;
}

declare module "renovate/dist/util/string-match.js" {
  /** The predicate of a `/regex/` or `!/regex/` value, or null for anything else. */
  export function getRegexPredicate(input: string): ((value: string) => boolean) | null;
}

declare module "renovate/dist/config/index.js" {
  export function getManagerConfig(config: RenovateConfig, manager: string): RenovateConfig;
}

declare module "renovate/dist/util/cache/memory/index.js" {
  export function init(): void;
  export function reset(): void;
  export function get<T = unknown>(key: string): T;
  export function set(key: string, value: unknown): void;
}

declare module "renovate/dist/types/errors/external-host-error.js" {
  export class ExternalHostError extends Error {
    constructor(err: Error, hostType?: string);
    err: Error;
    hostType: string | undefined;
  }
}

declare module "renovate/dist/config/app-strings.js" {
  // `scripts/generate-data.ts` calls it without a platform, for the unfiltered list.
  export function getConfigFileNames(platform?: string): string[];
}

declare module "renovate/dist/modules/datasource/api.js" {
  // `scripts/datasource-facts.ts` reads the facts; the lookup oracle test stubs `getReleases`
  // and `postprocessRelease`.
  export interface Datasource {
    defaultVersioning?: string;
    releaseTimestampSupport: boolean;
    releaseTimestampNote?: string;
    sourceUrlSupport: string;
    sourceUrlNote?: string;
    registryStrategy: string;
    getDefaultRegistryUrls(packageName: string): string[] | undefined;
    supportsCustomRegistry(packageName: string): boolean;
    getReleases(config: unknown): Promise<unknown>;
    postprocessRelease?(config: unknown, release: unknown): Promise<unknown>;
  }
  const datasources: ReadonlyMap<string, Datasource>;
  export default datasources;
}

declare module "renovate/dist/modules/manager/api.js" {
  // What `scripts/generate-data.ts` reads.
  interface Manager {
    supersedesManagers?: string[];
    updateDependency?: unknown;
    bumpPackageVersion?: unknown;
    updateLockedDependency?: unknown;
    lockFileMaintenanceSupport?: { fileNames: string[] };
  }
  const managers: ReadonlyMap<string, Manager>;
  export default managers;
}

declare module "renovate/dist/modules/datasource/docker/ecr.js" {
  export const ecrRegex: RegExp;
  export const ecrPublicRegex: RegExp;
}

declare module "renovate/dist/modules/datasource/maven/common.js" {
  export const MAVEN_REPO: string;
}

declare module "renovate/dist/modules/manager/custom/index.js" {
  export const customManagerList: string[];
}

declare module "renovate/dist/modules/platform/api.js" {
  import type { PlatformId } from "renovate/dist/constants/platforms.js";
  // Keyed by Renovate's own PlatformId union so the local-preset drift guard
  // can feed a key straight to `GlobalConfig.set({ platform })`.
  const platforms: ReadonlyMap<PlatformId, unknown>;
  export default platforms;
}

declare module "renovate/dist/modules/manager/types.js" {
  /**
   * One extracted dependency (roadmap 078). Structural subset of upstream's
   * PackageDependency — the fields the engine, snapshots and the app's
   * descriptor mapping read; extraction output carries more, which the JSON
   * snapshots capture without this type naming them.
   */
  export interface PackageDependency {
    depName?: string;
    packageName?: string;
    currentValue?: string | null;
    currentVersion?: string;
    currentDigest?: string;
    datasource?: string;
    depType?: string;
    versioning?: string;
    registryUrls?: (string | null)[] | null;
    lockedVersion?: string;
    skipReason?: string;
  }
  export interface PackageFileContent {
    deps: PackageDependency[];
    packageFileVersion?: string;
    datasource?: string;
    registryUrls?: string[];
    additionalRegistryUrls?: string[];
    extractedConstraints?: Record<string, string>;
    constraintsVersioning?: Record<string, string>;
    lockFiles?: string[];
    skipInstalls?: boolean | null;
    npmrc?: string;
  }
  /** Almost entirely optional upstream; `{}` suffices for the mapped managers. */
  export interface ExtractConfig {
    registryAliases?: Record<string, string>;
    npmrc?: string;
    repository?: string;
    skipInstalls?: boolean | null;
  }
  /** One entry of an `extractAllPackageFiles` result. */
  export interface PackageFile extends PackageFileContent {
    packageFile: string;
  }
}

declare module "renovate/dist/manager-default-configs.generated.js" {
  /** Every manager's default config subset — zero imports, already bundled
   *  transitively via loadManagerOptions(). */
  export const managerDefaultConfigs: Record<
    string,
    {
      displayName: string;
      defaultConfig: { managerFilePatterns?: string[]; enabled?: boolean };
    }
  >;
}

declare module "renovate/dist/config/options/scopes.js" {
  /** `parents` plus the expansion of `scopes`; `undefined` when an option declares neither. */
  export function getAllowedParents(option: {
    parents?: readonly string[];
    scopes?: readonly string[];
  }): string[] | undefined;
}

declare module "renovate/dist/workers/repository/extract/file-match.js" {
  /** Upstream's path-only matching step — minimatch/regex/logger only. */
  export function getMatchingFiles(
    config: { manager: string; managerFilePatterns: string[] },
    allFiles: string[],
  ): string[];
  export function getIncludedFiles(fileList: string[], includePaths?: string[]): string[];
  export function filterIgnoredFiles(fileList: string[], ignorePaths?: string[]): string[];
}

declare module "renovate/dist/config/index.js" {
  export function getManagerConfig(config: RenovateConfig, manager: string): RenovateConfig;
}

declare module "renovate/dist/config/modules-data.js" {
  export function getManagerCategories(manager: string): string[] | undefined;
}

declare module "renovate/dist/modules/manager/custom/regex/utils.js" {
  export function regexMatchAll(regex: RegExp, content: string): RegExpExecArray[];
}

declare module "renovate/dist/util/fs/index.js" {
  /** The single fs door every manager extract path goes through. Replaced by
   *  shims/fs.ts in the browser graph; real (under GlobalConfig.localDir) in
   *  the golden project. */
  export function writeLocalFile(fileName: string, fileContent: string): Promise<void>;
  export function readLocalFile(fileName: string, encoding: string): Promise<string | null>;
}

/**
 * Every mapped manager's standard extract entry point, in one wildcard: the
 * dist ships no types, the signature is uniform `(content, packageFile,
 * config) → MaybePromise<PackageFileContent | null>` (managers that take
 * fewer arguments simply ignore the rest), and per-manager declarations at
 * this count would be 90 copies of the same shape. The nonstandard entries —
 * maven's `extractPackage`, npm's internal single-file function — keep exact
 * declarations below, which take precedence over this pattern.
 */
declare module "renovate/dist/modules/manager/*" {
  import type { ExtractConfig, PackageFileContent } from "renovate/dist/modules/manager/types.js";
  export function extractPackageFile(
    content: string,
    packageFile: string,
    config: ExtractConfig,
  ): PackageFileContent | null | Promise<PackageFileContent | null>;
}

/**
 * The two custom managers (roadmap 063). Their config argument is the user's
 * own `customManagers[]` block — matchStrings, fileFormat and the `*Template`
 * fields are read straight off it, so it is modelled as open data.
 */
declare module "renovate/dist/modules/manager/custom/regex/index.js" {
  import type { PackageFileContent } from "renovate/dist/modules/manager/types.js";
  export interface CustomExtractConfig {
    customType?: unknown;
    matchStrings?: unknown;
    matchStringsStrategy?: unknown;
    fileFormat?: unknown;
    [field: string]: unknown;
  }
  export function extractPackageFile(
    content: string,
    packageFile: string,
    config: CustomExtractConfig,
  ): PackageFileContent | null;
}

declare module "renovate/dist/modules/manager/custom/jsonata/index.js" {
  import type { CustomExtractConfig } from "renovate/dist/modules/manager/custom/regex/index.js";
  import type { PackageFileContent } from "renovate/dist/modules/manager/types.js";
  export function extractPackageFile(
    content: string,
    packageFile: string,
    config: CustomExtractConfig,
  ): Promise<PackageFileContent | null>;
}

declare module "renovate/dist/modules/manager/flux/extract.js" {
  import type { ExtractConfig, PackageFile } from "renovate/dist/modules/manager/types.js";
  export function extractAllPackageFiles(
    config: ExtractConfig,
    packageFiles: string[],
  ): Promise<PackageFile[] | null>;
}

declare module "renovate/dist/modules/manager/gradle/extract.js" {
  import type { ExtractConfig, PackageFile } from "renovate/dist/modules/manager/types.js";
  export function extractAllPackageFiles(
    config: ExtractConfig,
    packageFiles: string[],
  ): Promise<PackageFile[] | null>;
}

declare module "renovate/dist/modules/manager/maven/extract.js" {
  import type {
    ExtractConfig,
    PackageFile,
    PackageFileContent,
  } from "renovate/dist/modules/manager/types.js";
  export function extractAllPackageFiles(
    config: ExtractConfig,
    packageFiles: string[],
  ): Promise<PackageFile[] | null>;
  /** The pure single-file function — the api's extractAllPackageFiles wraps it
   *  with parent-POM resolution the single-file path deliberately skips. */
  export function extractPackage(
    rawContent: string,
    packageFile: string,
    config: ExtractConfig,
  ): PackageFileContent | null;
}

declare module "renovate/dist/modules/manager/npm/extract/common/catalogs.js" {
  import type { PackageDependency } from "renovate/dist/modules/manager/types.js";
  /** Pure catalog→deps mapping over plain package.json data — the one piece
   *  of yarn.js's surface with no yarn library behind it, reused verbatim by
   *  shims/npm-yarn.ts. */
  export function extractCatalogDeps(
    catalogs: { name: string; dependencies: Record<string, string> }[],
    npmManager?: "pnpm" | "yarn",
  ): PackageDependency[];
}

declare module "renovate/dist/modules/manager/npm/extract/index.js" {
  import type { ExtractConfig, PackageFileContent } from "renovate/dist/modules/manager/types.js";
  /** npm's internal single-file function — the api has only
   *  extractAllPackageFiles, whose postExtract lockfile sweep this skips. */
  export function extractPackageFile(
    content: string,
    packageFile: string,
    config: ExtractConfig,
  ): Promise<PackageFileContent | null>;
}

declare module "renovate/dist/modules/manager/npm/schema.js" {
  interface NpmSchema<T> {
    safeParse(content: string): NpmSchemaResult<T>;
    safeParseAsync(content: string): Promise<NpmSchemaResult<T>>;
  }
  type NpmSchemaResult<T> =
    | { success: true; data: T }
    | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  export interface CatalogFile {
    catalog?: Record<string, string>;
    catalogs?: Record<string, Record<string, string>>;
  }
  export const PnpmWorkspaceFile: NpmSchema<CatalogFile>;
  export const YarnConfig: NpmSchema<CatalogFile>;
}

declare module "renovate/dist/modules/manager/npm/extract/pnpm.js" {
  import type { CatalogFile } from "renovate/dist/modules/manager/npm/schema.js";
  import type { PackageFileContent } from "renovate/dist/modules/manager/types.js";
  export function extractPnpmWorkspaceFile(
    workspaceFile: CatalogFile,
    packageFile: string,
  ): Promise<PackageFileContent>;
}

declare module "renovate/dist/modules/manager/npm/extract/yarn.js" {
  import type { CatalogFile } from "renovate/dist/modules/manager/npm/schema.js";
  import type { PackageFileContent } from "renovate/dist/modules/manager/types.js";
  export function extractYarnCatalogs(
    catalogs: CatalogFile,
    packageFile: string,
    hasPackageManager: boolean,
  ): Promise<PackageFileContent>;
}

declare module "renovate/dist/modules/manager/npm/extract/common/package-file.js" {
  export function hasPackageManager(packageJsonDir: string): Promise<boolean>;
}

declare module "renovate/dist/util/yaml.js" {
  export function parseSingleYaml(content: string): unknown;
}

declare module "renovate/package.json" {
  const pkg: { name: string; version: string };
  export default pkg;
}

declare module "renovate/renovate-schema.json" {
  const schema: Record<string, unknown>;
  export default schema;
}

// Not renovate/dist, but reached the same way: a transitive dep the shim
// plugin resolves by path for shims/base-image.ts (pnpm's strict layout hides
// it from this package).
declare module "@containerbase/base/tools.json" {
  export const tools: Record<string, { parent?: string; minVersion?: string; type?: string }>;
}

// Not for `src/`, whose bundle must not reach the datasource classes: the tables behind the
// rules `simulate-vulnerability.ts` builds.
declare module "renovate/dist/util/vulnerability/ecosystem.js" {
  export const datasourceToOsvEcosystem: Record<string, string>;
  export const githubEcosystemToDatasource: Record<string, string[]>;
}

declare module "renovate/dist/modules/platform/index.js" {
  export function setPlatformApi(name: string): void;
}

declare module "renovate/dist/workers/repository/init/vulnerability.js" {
  export function detectVulnerabilityAlerts(
    config: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
}

declare module "renovate/dist/workers/repository/process/vulnerabilities.js" {
  export class Vulnerabilities {
    constructor(osvOffline: unknown);
    appendVulnerabilityPackageRules(
      config: Record<string, unknown>,
      packageFiles: Record<string, unknown>,
    ): Promise<void>;
  }
}
