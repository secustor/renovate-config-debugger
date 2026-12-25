export { runPipeline } from "./pipeline";
export {
  type CustomManagerInput,
  EXTRACTABLE_MANAGERS,
  type ExtractableMatch,
  type ExtractableWalk,
  type ExtractableWalkOptions,
  type ExtractCustomRequest,
  extractCustomDeps,
  type ExtractedDependency,
  type ExtractedPackageFile,
  extractDeps,
  type ExtractFile,
  type ExtractOutcome,
  type ExtractRequest,
  isManagerOffByDefault,
  matchExtractableManagers,
  matchManagersForFile,
  SUPERSEDES_MANAGERS,
} from "./extract";
export type { CustomExtractionReport, MatchStringReport } from "./extract-explain";
export {
  type ExtractionPlan,
  type FileSelection,
  type ManagerClaim,
  managerExtractConfig,
  type NotRunReason,
  planExtraction,
  planManager,
} from "./extract-plan";
export {
  findRe2Incompatibilities,
  type Re2Incompatibility,
  re2UnsupportedSyntax,
} from "./regex-dialect";
export type { CustomManagerType, PackageDependency } from "./renovate-adapter";
export { globalOnlyOptionNames, removeGlobalConfig } from "./config-scope";
export {
  type ClauseEvaluation,
  type DependencyDescriptor,
  type FlattenResult,
  type MergedKey,
  keysSetAfterBlock,
  type MergeStep,
  type RuleEvaluation,
  simulatePackageRules,
  type SimulationResult,
  UPDATE_TYPE_KEYS,
} from "./simulate-package-rules";
export type { SimulatedVulnerability } from "./simulate-vulnerability";
export type { SimulatedBranch } from "./simulate-branch";
export type { ConfigLayer } from "./simulate-base";
export { notModelledNote } from "./simulate-effects";
export {
  type EvaluationErrorSummary,
  hasEvaluationError,
  isNoInputNoMatch,
  type MissingInputSummary,
} from "./simulate-missing-inputs";
export {
  compareSimulations,
  type ComparisonMode,
  type ConfigKeyDelta,
  type RuleRef,
  type SignatureChange,
  type SimulationComparison,
} from "./simulate-compare";
export {
  type AuthRefreshHandler,
  getPresetAuth,
  type PresetAuth,
  type PresetTokenKey,
  resolveAuthToken,
  setAuthRefreshHandler,
  setPresetAuth,
} from "./auth";
export { deriveUpdateType, renovateVersion } from "./version";
export { getManagerCategories, mergeChildConfig } from "./renovate-adapter";
export {
  getOptionIndex,
  type OptionDoc,
  type OptionIndex,
  type OptionPlacement,
  type OptionRequiredIf,
  isFreeFormOption,
  optionsSourceUrl,
  PATTERN_MATCHING_NOTE,
  PATTERN_RULES,
  REQUIRED_IF_NOTE,
  runtimeNotesFor,
  TEMPLATES_DOCS_URL,
} from "./option-docs";
export { listDatasourceNames, listManagerNames } from "./registries";
export {
  type ErrorFixResult,
  type ErrorTranslation,
  findMentionedOption,
  translateMessage,
  type TranslatedMessage,
} from "./error-translations";
export { applyFixToText, type AppliedTextFix } from "./error-fix-text";
// `./text-scan` is deliberately NOT on the barrel: its readers are first-paint
// modules, and this barrel pulls the whole Renovate graph in with it. They take
// it from the `@renovate-config-debugger/engine/text-scan` subpath instead.
export {
  computeDescriptionProvenance,
  type DescriptionAttribution,
  type DescriptionProvenance,
  type DescriptionSource,
  type DroppedDescription,
  type DroppedDescriptionReason,
  type RuleDescriptionAttribution,
  type UnattributedDescription,
} from "./trace/description-provenance";
export {
  computeProvenance,
  computeRuleProvenance,
  type KeyProvenance,
  type ProvenanceLayer,
  type ProvenanceStep,
  type RuleAttribution,
} from "./trace/provenance";
export {
  computeResolvedConfig,
  type ResolvedConfigMode,
  type ResolvedConfigOutput,
} from "./trace/resolved-config";
export { parseInjectedPreset, presetInjectionKey } from "./shims/presets/injection";
export {
  CONFIG_FILE_NAMES,
  extractPackageJsonConfig,
  fetchRepoConfig,
  fetchRepoFile,
  fetchRepoTree,
  RepoConfigNotFoundError,
  type RepoConfigRequest,
  type RepoConfigResult,
  type RepoFileRequest,
  type RepoPlatform,
  type RepoTreeRequest,
  type RepoTreeResult,
} from "./shims/repo-config";
export { ROOT_NODE_ID, STAGE_IDS } from "./trace/model";
export type {
  PipelineInput,
  PresetNode,
  PresetNodeState,
  PresetSourceRef,
  StageId,
  StageStatus,
  TraceEvent,
  TraceResult,
  ValidationMessage,
} from "./trace/model";
