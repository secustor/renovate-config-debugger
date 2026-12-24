import { errorMessage } from "./errors";
import { isNullOrUndefined, isPlainObject, isString } from "./is";
import { jsonEqual, jsonText } from "./json";
import { snapshot } from "./lib";
import { enqueueEngineTask } from "./pipeline";
import {
  type EffectiveRangeStrategy,
  effectiveRangeStrategy,
  effectNotes,
} from "./simulate-effects";
import {
  type EvaluationErrorSummary,
  humanFieldList,
  isFailingClause,
  type MissingInputSummary,
  summarizeEvaluationErrors,
  summarizeMissingInputs,
} from "./simulate-missing-inputs";
import {
  GlobalConfig,
  compileTemplate,
  getDefaultConfig,
  memCache,
  mergeChildConfig,
  packageRuleMatchers,
  templateConfigOptions,
  templateFields,
  validateConfig,
} from "./renovate-adapter";
import { alertRule, type SimulatedVulnerability } from "./simulate-vulnerability";
import { type SimulatedBranch, simulateBranch } from "./simulate-branch";
import { baseConfig, type ConfigLayer, MANAGER_SCOPED_OPTIONS, ruleCount } from "./simulate-base";
import { updateDependency as updateDependencyManagers } from "../data/managers.generated.json";
import { templateVariables } from "./template-variables";
import { countNoun } from "./text";
import type { ValidationMessage } from "./trace/model";

/**
 * Roadmap 006: the packageRules simulator. Evaluates a completed run's
 * `finalConfig.packageRules` against a user-described hypothetical dependency
 * update using Renovate's REAL matcher registry (upstream
 * `lib/util/package-rules/matchers.ts`, via the adapter), records a
 * per-clause verdict for every rule, and replicates `applyPackageRules`'s merge tail
 * (removeMatchers + mergeChildConfig, cumulative and in order) so the final
 * per-dependency config matches what Renovate would compute.
 *
 * The sequence is upstream `flattenUpdates`'s: the manager block and the
 * datasource defaults (`./simulate-base`), the rules, then
 * `mergeChildConfig(config, config[updateType])` and the removal of every
 * update-type block (roadmap 012), then ALL rules again against the merged
 * config. A rule can therefore win over the user's own `major` block. Lock file
 * maintenance runs block, rules, block, rules. What the block changed is
 * recorded on `result.flattened`.
 *
 * Roadmap 044: every merge also records a full before/after config snapshot
 * (`result.mergeSteps`), so the app can show HOW the final config accumulated.
 *
 * The one deliberate gap: `matchConfidence` needs a Merge Confidence API
 * token and upstream THROWS without one, so rules containing it are reported
 * as "not-simulated" instead of being decided — mirroring that a real run
 * would abort rather than silently match or skip.
 *
 * A rule carrying a NESTED `packageRules` array (what `extends: ["group:…"]`
 * inside a rule resolves to) is treated exactly as `applyPackageRules` treats
 * it: the first pass does not descend into the nested array and appends it to
 * the rule list, so the second pass evaluates its rules on their own. A rule
 * with no top-level `match*` clause matches every dependency, because upstream
 * `matchesRule` skips every matcher that returns null and then returns true. The hoisting a resolved config
 * usually shows is Renovate's OWN, applied earlier: `migrateConfig`'s flatten
 * block, which `pipeline.ts` runs on the resolved config in the same position
 * upstream `mergeRenovateConfig` does. Do not replicate it here — that would
 * double-apply it. See the `group:`-preset block in
 * test/simulate-package-rules.node.test.ts.
 */

/** Everything the 19 matchers can read about a hypothetical dependency update. */
export interface DependencyDescriptor {
  manager?: string;
  datasource?: string;
  packageName?: string;
  /** Defaults to `packageName` when omitted. */
  depName?: string;
  depType?: string;
  /** Read only when depType is unset — upstream DepTypesMatcher prefers depType. */
  depTypes?: string[];
  packageFile?: string;
  lockFiles?: string[];
  currentValue?: string;
  currentVersion?: string;
  lockedVersion?: string;
  newValue?: string;
  /** The version `newValue` stands for, when that is a range. */
  newVersion?: string;
  /** The package a replacement update switches to. */
  newName?: string;
  /** Read by branch names. Derived from newVersion or newValue when omitted. */
  newMajor?: number;
  newMinor?: number;
  /** The property several dependencies take their version from (maven, gradle,
   *  ant). Renovate groups them by it. */
  sharedVariableName?: string;
  updateType?: string;
  /** In-range "bump" updates match `matchUpdateTypes: ["bump"]`. */
  isBump?: boolean;
  /** Held back by `minimumReleaseAge` or `minimumConfidence`. Decides whether the
   *  branch opens; no rule reads it. */
  pending?: boolean;
  /** Simulates the update as a security update: adds the rule Renovate builds
   *  from the alert. */
  vulnerability?: SimulatedVulnerability;
  /** Whether the update is breaking per its versioning (matchIsBreaking). */
  isBreaking?: boolean;
  versioning?: string;
  sourceUrl?: string;
  registryUrls?: string[];
  categories?: string[];
  repository?: string;
  baseBranch?: string;
  /** ISO timestamp of the current version's release (matchCurrentAge). */
  currentVersionTimestamp?: string;
  /** Read only by matchConfidence, which is never simulated. */
  mergeConfidenceLevel?: string;
}

/**
 * Every key {@link DependencyDescriptor} has, as a set. `Record<keyof …, true>`
 * is the invariant: a new descriptor field is a compile error here, never a key
 * the unknown-key note starts mislabeling.
 */
export const DESCRIPTOR_KEY_SET = {
  manager: true,
  datasource: true,
  packageName: true,
  depName: true,
  depType: true,
  depTypes: true,
  packageFile: true,
  lockFiles: true,
  currentValue: true,
  currentVersion: true,
  lockedVersion: true,
  newValue: true,
  newVersion: true,
  newName: true,
  newMajor: true,
  newMinor: true,
  sharedVariableName: true,
  updateType: true,
  isBump: true,
  isBreaking: true,
  pending: true,
  vulnerability: true,
  versioning: true,
  sourceUrl: true,
  registryUrls: true,
  categories: true,
  repository: true,
  baseBranch: true,
  currentVersionTimestamp: true,
  mergeConfidenceLevel: true,
} as const satisfies Record<keyof DependencyDescriptor, true>;

export interface SimulationInput {
  /** The effective config whose packageRules run (a run's `finalConfig`). */
  config: Record<string, unknown>;
  dep: DependencyDescriptor;
}

/**
 * Roadmap 018: the matcher return `boolean | null` is reported at three
 * levels of precision instead of the old two:
 * - `matched` — the matcher returned `true`.
 * - `no-match` — the matcher returned `false` AND at least one input field it
 *   reads was set on the dependency: a genuine mismatch (e.g. the money-shot
 *   `matchSourceUrls: [...] — no match against sourceUrl = "…"`).
 * - `no-input` — the matcher returned `false` because NONE of the fields it
 *   reads were set on the simulated dependency (upstream's fail-closed
 *   `if (!sourceUrl) return false`). Still fails the rule (verdict → no-match,
 *   oracle-identical), but is reported as "evaluated false — the simulated
 *   dependency has no sourceUrl (Renovate treats a missing value as a
 *   non-match)" rather than "skipped", so it reads as the real (if
 *   fail-closed) verdict it is, not as "not evaluated".
 * - `not-applicable` — the matcher returned `null` (it could not evaluate the
 *   clause, e.g. an unparseable age range); upstream skips it, so it does not
 *   affect whether the rule matches.
 */
export type ClauseState =
  | "matched"
  | "no-match"
  | "no-input"
  | "not-applicable"
  | "not-simulated"
  | "error";

export interface ClauseEvaluation {
  /** The `match*` selector key, e.g. `matchPackageNames`. */
  key: string;
  /** The clause's value inside the rule. */
  value: unknown;
  state: ClauseState;
  /** The input fields the matcher consulted, for human explanations. */
  inputValues: Record<string, unknown>;
  /** The dependency fields this matcher reads (for a "no X set" explanation). */
  readFields: readonly string[];
  /** Present for no-input / not-applicable / not-simulated / error states. */
  note?: string;
}

export type RuleVerdict = "matched" | "no-match" | "not-simulated";

/** One key the rule changed on the cumulative per-dependency config. */
export interface MergedKey {
  key: string;
  before?: unknown;
  after?: unknown;
}

/**
 * The update-type flattening step (roadmap 012), replicating upstream
 * `flattenUpdates`: after packageRules merge, `config[updateType]` is merged
 * up into the config and every update-type block is dropped.
 */
export interface FlattenResult {
  /** The update's type whose block was merged, e.g. `minor` (if any was set). */
  updateType?: string;
  /** Keys the update-type block set/changed on the final config (may be empty). */
  merged: MergedKey[];
  /**
   * Every standard update-type block present on the resolved config *before*
   * flattening (`major`/`minor`/`patch`/`pin`/`digest`/`lockFileMaintenance`/
   * `replacement`), so the UI can explain when a setting is scoped to update
   * types other than the current one.
   */
  blocks: Record<string, Record<string, unknown>>;
  /**
   * Roadmap 047: which of `blocks`' keys the USER authored, as opposed to
   * merely inheriting Renovate's own pinned defaults (`getDefaultConfig()`).
   * Renovate's defaults declare all seven update-type blocks on every config
   * (major/minor/patch empty, the rest with their own baked-in defaults), so
   * "the block is present" is true on nearly every run — not interesting on
   * its own. A key here means the block's content differs from what
   * `getDefaultConfig()` ships for that key (or, for a key defaults doesn't
   * define at all, that it's present with non-empty content) — i.e. a human
   * actually put something in it.
   */
  authoredBlocks: string[];
}

export interface RuleEvaluation {
  /** Position in `packageRules`. */
  index: number;
  /** `matched` when the rule matched in either pass; a note says when only one did. */
  verdict: RuleVerdict;
  /** Every `match*` clause present on the rule, in matcher-registry order. */
  clauses: ClauseEvaluation[];
  /** Keys this rule set/changed over both passes: the first `before`, the last
   *  `after` (matched rules only). */
  merged?: MergedKey[];
  /** Set on the rule Renovate builds from a vulnerability alert. It is not in
   *  the config's `packageRules`. */
  synthetic?: true;
  /** Rule-level caveats (ignored selectors, broken templates, …). */
  notes: string[];
}

/**
 * Roadmap 044: one merge in the sequence that built the final per-dependency
 * config, with the FULL config on both sides so the UI can step through the
 * accumulation (per-step diff = `before` → `after`, cumulative diff =
 * `mergeSteps[0].before` → this step's `after`).
 *
 * The steps are contiguous by construction: `mergeSteps[i].after` is
 * `mergeSteps[i + 1].before`, and `mergeSteps[0].before` is the pre-rules base
 * (the effective config with the dependency's fields layered on, exactly the
 * `PackageRuleInputConfig` upstream builds). Snapshots are structured clones,
 * so a later merge can never mutate an earlier step's record.
 */
export interface MergeStep {
  /**
   * `rule` — a MATCHING packageRule's merge (upstream `mergeChildConfig` in the
   * `applyPackageRules` tail). `flatten` — upstream's update-type flattening
   * (`flattenUpdates`), present when it merged something up or when a
   * second-pass step follows it.
   */
  kind: "rule" | "flatten";
  /**
   * Which of Renovate's two passes over the rules this merge belongs to. A
   * second-pass rule step exists only where the rule changed something again.
   * Set on a flatten step only for lock file maintenance, which has two.
   */
  pass?: 1 | 2;
  /** `kind: "rule"` only — the rule's position in `packageRules`, i.e. the
   *  `RuleEvaluation.index` whose identity/provenance names this step. */
  ruleIndex?: number;
  /** `kind: "flatten"` only — the update type whose block merged up. */
  updateType?: string;
  /** The cumulative config before this merge. */
  before: Record<string, unknown>;
  /** The cumulative config after this merge. */
  after: Record<string, unknown>;
  /**
   * The keys this merge set/changed. Entries a second pass only appends again
   * (`addLabels`, `description`) are left out. For the flatten step this
   * names what the update-type block merged UP; the step's before/after
   * additionally shows the update-type blocks being dropped, because that is
   * the other half of what `flattenUpdates` does.
   */
  merged: MergedKey[];
}

export interface SimulationResult {
  rules: RuleEvaluation[];
  /**
   * The rules that failed SOLELY because the simulated dependency left a field
   * they read unset, grouped by that field — descriptive only, computed after
   * the loop from the finished verdicts, read by nothing in the merge tail.
   *
   * It rides on the RESULT rather than on the rows because every surface that
   * scopes the rule list (`notable`, `matched`, MCP's elision) drops exactly
   * those rows: a fact carried inside the array is a fact the filter can hide.
   * Always present — `{ rules: 0, groups: [] }` when there is nothing to say.
   */
  missingInputs: MissingInputSummary;
  /**
   * The rules a matcher THREW on (roadmap 073) — same reasoning as
   * `missingInputs`, one step more serious: upstream treats a throwing matcher
   * as a non-match, so these rules wear an ordinary `no-match` and a scoped
   * view would drop "the tool could not evaluate this rule" without a trace.
   * Always present — `{ rules: 0, selectors: [], messages: [],
   * sampleRuleIndexes: [] }` when every clause was evaluated.
   */
  evaluationErrors: EvaluationErrorSummary;
  /** Exactly what the second `applyPackageRules` returns (dep fields included).
   *  Appending options hold the entries of both passes, as in Renovate. */
  rawFinalConfig: Record<string, unknown>;
  /**
   * `rawFinalConfig` without `packageRules`, update-type blocks, list entries
   * the second pass repeated, and synthetic descriptor fields that no rule
   * changed — the per-dependency config for display.
   */
  finalDependencyConfig: Record<string, unknown>;
  /** What Renovate's update-type flattening changed (roadmap 012). */
  flattened: FlattenResult;
  /** What the manager block and the datasource's own defaults changed before the
   *  first rule ran, in that order. Empty when neither changed anything. */
  layers: ConfigLayer[];
  /**
   * Roadmap 044: the merge sequence that produced the config above, one entry
   * per MATCHING rule (in order), the update-type flattening step when it merged
   * something, and the rules that changed something again in the second pass.
   * Empty when no rule matched and nothing was flattened.
   */
  mergeSteps: MergeStep[];
  /**
   * What `rangeStrategy` means for this manager: `auto` is `replace` for pep621
   * and `update-lockfile` for npm. Absent without a built-in manager.
   */
  effectiveRangeStrategy?: EffectiveRangeStrategy;
  /** The branch the update lands in. Absent when Renovate would not raise it. */
  branch?: SimulatedBranch;
  /** `validateConfig("repo", { packageRules })` output for the rules block. */
  errors: ValidationMessage[];
  warnings: ValidationMessage[];
  /** Simulation-level caveats. */
  notes: string[];
}

interface MatcherDescriptor {
  /** The packageRules selector the matcher reads. */
  readonly key: string;
  /** The input-config fields the matcher consults, for UI explanations. */
  readonly inputFields: readonly string[];
}

/**
 * Selector key + read fields for each entry of Renovate's matcher registry,
 * by position. Must stay aligned with the upstream registry
 * (`lib/util/package-rules/matchers.ts`) — length-checked at runtime.
 */
export const MATCHER_TABLE: readonly MatcherDescriptor[] = [
  { key: "matchConfidence", inputFields: ["mergeConfidenceLevel"] },
  { key: "matchRepositories", inputFields: ["repository"] },
  { key: "matchBaseBranches", inputFields: ["baseBranch"] },
  { key: "matchCategories", inputFields: ["categories"] },
  { key: "matchManagers", inputFields: ["manager"] },
  { key: "matchFileNames", inputFields: ["packageFile", "lockFiles"] },
  { key: "matchDatasources", inputFields: ["datasource"] },
  { key: "matchPackageNames", inputFields: ["packageName"] },
  { key: "matchDepNames", inputFields: ["depName"] },
  { key: "matchDepTypes", inputFields: ["depType", "depTypes"] },
  { key: "matchCurrentValue", inputFields: ["currentValue"] },
  {
    key: "matchCurrentVersion",
    inputFields: ["versioning", "currentValue", "currentVersion", "lockedVersion"],
  },
  { key: "matchUpdateTypes", inputFields: ["updateType", "isBump"] },
  { key: "matchIsBreaking", inputFields: ["isBreaking"] },
  { key: "matchSourceUrls", inputFields: ["sourceUrl"] },
  { key: "matchRegistryUrls", inputFields: ["registryUrls"] },
  { key: "matchNewValue", inputFields: ["newValue"] },
  { key: "matchCurrentAge", inputFields: ["currentVersionTimestamp"] },
  { key: "matchJsonata", inputFields: [] },
];

const KNOWN_SELECTORS = new Set(MATCHER_TABLE.map((entry) => entry.key));

/**
 * The update-type config blocks Renovate flattens and then deletes, in the
 * exact set and order of upstream `flattenUpdates`. `rollback`/`bump` are NOT
 * flattenable blocks upstream and are intentionally absent.
 *
 * Exported (roadmap 046) so the app can flatten a BASE config the same way
 * before diffing it against `finalDependencyConfig` — without the shared set,
 * the blocks this replication always deletes read as "removed by the rules".
 */
export const UPDATE_TYPE_KEYS = [
  "major",
  "minor",
  "patch",
  "pin",
  "digest",
  "lockFileMaintenance",
  "replacement",
] as const;

type Config = Record<string, unknown>;

const NOT_SIMULATED_NOTE =
  "not simulated — matchConfidence requires a Merge Confidence API token; " +
  "a real Renovate run without one throws instead of evaluating the rule";

export function simulatePackageRules(
  input: SimulationInput,
  signal?: AbortSignal,
): Promise<SimulationResult> {
  return enqueueEngineTask(() => execute(input), signal);
}

/**
 * The descriptor as config fields, undefineds dropped, with the two name
 * fields cross-defaulted — plus the notes that make the defaulting visible.
 *
 * Roadmap 062 (2026-07 persona study, 3 of 9 sessions): a `{"depName":"react"}`
 * simulation used to report EVERY `matchPackageNames` clause as `no-input`,
 * because that matcher reads `packageName` only. No real Renovate run behaves
 * that way: the fetch worker fills `packageName` in long before packageRules
 * are applied — renovate 44.7.4,
 * `dist/workers/repository/process/fetch.js:21` (`dep.packageName ??=
 * dep.depName`) and again at `:37` on the merged config, after the pre-lookup
 * rules. Mirroring it here is the difference between a simulation of Renovate
 * and a simulation of the matcher.
 *
 * Both directions are noted rather than applied silently: the defaulted value
 * is what the clause evidence then quotes, and a reader who did not type that
 * field deserves to see where it came from.
 */
function buildDepFields(dep: DependencyDescriptor): {
  fields: Record<string, unknown>;
  notes: string[];
} {
  const {
    pending: _pending,
    vulnerability: _vulnerability,
    ...withDefaults
  }: DependencyDescriptor = dep;
  const notes: string[] = [];
  if (withDefaults.depName === undefined && withDefaults.packageName !== undefined) {
    withDefaults.depName = withDefaults.packageName;
    notes.push(
      `depName defaulted from packageName ("${withDefaults.packageName}") — ` +
        "Renovate does the same before matching",
    );
  } else if (withDefaults.packageName === undefined && withDefaults.depName !== undefined) {
    withDefaults.packageName = withDefaults.depName;
    notes.push(
      `packageName defaulted from depName ("${withDefaults.depName}") — ` +
        "Renovate does the same before matching, so `matchPackageNames` sees it",
    );
  }
  const fields: Record<string, unknown> = {};
  // Kept, not dropped: the `--format json` descriptor echo is what makes a
  // typo visible, and the note is the only other warning it gets.
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(withDefaults)) {
    if (value !== undefined) {
      fields[key] = value;
    }
    // `hasOwnProperty`, not `in`: a descriptor key named `toString` or
    // `constructor` would otherwise pass as a known field.
    if (!Object.prototype.hasOwnProperty.call(DESCRIPTOR_KEY_SET, key)) {
      unknown.push(key);
    }
  }
  if (unknown.length > 0) {
    notes.push(
      `${countNoun(unknown.length, "key")} ignored ` +
        `(${unknown.map((key) => `\`${key}\``).join(", ")}) — no matcher reads keys ` +
        "outside the descriptor, `matchJsonata` aside; check the spelling against " +
        "the descriptor's fields",
    );
  }
  return { fields, notes };
}

/** Lock file maintenance updates no dependency, so Renovate gives the rules none
 *  of these fields and a rule that matches names cannot select it. */
const DEPENDENCY_FIELDS = [
  "depName",
  "packageName",
  "datasource",
  "depType",
  "depTypes",
  "currentValue",
  "currentVersion",
  "lockedVersion",
  "newValue",
  "newVersion",
  "newName",
  "newMajor",
  "newMinor",
  "sharedVariableName",
  "vulnerability",
  "isBreaking",
  "sourceUrl",
  "currentVersionTimestamp",
] as const satisfies readonly (keyof DependencyDescriptor)[];

/** Whether a rule failed on a field that lock file maintenance never has, so
 *  setting it would not help. */
function readsDependency(rule: RuleEvaluation): boolean {
  return rule.clauses.some(
    (clause) =>
      clause.state === "no-input" &&
      clause.readFields.every((field) => DEPENDENCY_FIELDS.some((name) => name === field)),
  );
}

function maintenanceDescriptor(dep: DependencyDescriptor): {
  dep: DependencyDescriptor;
  notes: string[];
} {
  const dropped = DEPENDENCY_FIELDS.filter((key) => dep[key] !== undefined);
  const entries = Object.entries(dep).filter(([key]) => !dropped.some((name) => name === key));
  return {
    dep: Object.fromEntries(entries),
    notes:
      dropped.length === 0
        ? []
        : [
            `${codeList(dropped)} ignored: lock file maintenance has no dependency, so a rule that ` +
              "matches one of these fields never applies to it",
          ],
  };
}

const codeList = (keys: readonly string[]): string => keys.map((key) => `\`${key}\``).join(", ");

/** Upstream removeMatchers: strip every key starting with match/exclude. */
function removeMatchers(rule: Record<string, unknown>): Record<string, unknown> {
  const out = { ...rule };
  for (const key of Object.keys(out)) {
    if (key.startsWith("match") || key.startsWith("exclude")) {
      delete out[key];
    }
  }
  return out;
}

/**
 * ASCII approximation of the `slugify` package with `{ lower: true }` (used
 * upstream to derive `groupSlug` from `groupName`): keep word chars and
 * slugify's allowed punctuation, collapse whitespace to `-`, lowercase.
 */
function slugifyLite(input: string): string {
  return input
    .normalize()
    .trim()
    .replace(/[^\w\s$*_+~.()'"!\-:@]+/g, "")
    .replace(/\s+/g, "-")
    .toLowerCase();
}

const TEMPLATE_VARIABLES: ReadonlySet<string> = new Set([
  ...Object.keys(templateFields),
  ...templateConfigOptions,
]);

/** Compiles an override/sourceUrl value against the config so far, as upstream
 *  does. A template that does not compile stays as text. */
function applyTemplate(value: string, field: string, config: Config, notes: string[]): string {
  if (!value.includes("{{")) {
    return value;
  }
  const unknown = templateVariables(value).filter((name) => !TEMPLATE_VARIABLES.has(name));
  if (unknown.length > 0) {
    notes.push(
      `${field} reads ${codeList(unknown)}, which Renovate does not offer to templates — it renders as empty text`,
    );
  }
  try {
    return compileTemplate(value, config);
  } catch (err) {
    notes.push(
      `${field} is not a valid template (${errorMessage(err)}) — a real Renovate run would throw here; ` +
        "the simulator kept the text",
    );
    return value;
  }
}

async function evaluateRule(
  index: number,
  inputConfig: Record<string, unknown>,
  rule: Record<string, unknown>,
): Promise<RuleEvaluation> {
  const clauses: ClauseEvaluation[] = [];
  const notes: string[] = [];
  let verdict: RuleVerdict = "matched";

  for (const [position, entry] of MATCHER_TABLE.entries()) {
    const value = rule[entry.key];
    // MergeConfidenceMatcher skips null too (isNullOrUndefined); the rest
    // check isUndefined only.
    const present = entry.key === "matchConfidence" ? value != null : value !== undefined;
    if (!present) {
      continue;
    }
    const inputValues: Record<string, unknown> = {};
    for (const field of entry.inputFields) {
      if (inputConfig[field] !== undefined) {
        inputValues[field] = inputConfig[field];
      }
    }
    const readFields = entry.inputFields;
    if (entry.key === "matchConfidence") {
      clauses.push({
        key: entry.key,
        value,
        state: "not-simulated",
        inputValues,
        readFields,
        note: NOT_SIMULATED_NOTE,
      });
      // The registry evaluates matchConfidence FIRST, so a real run throws
      // before any other clause of this rule is consulted.
      verdict = "not-simulated";
      continue;
    }
    const matcher = packageRuleMatchers[position];
    if (!matcher) {
      throw new Error(
        `Renovate's matcher registry no longer aligns with the simulator table (index ${position})`,
      );
    }
    try {
      const raw = await matcher.matches(inputConfig, rule);
      if (raw === true) {
        clauses.push({ key: entry.key, value, state: "matched", inputValues, readFields });
      } else if (raw === false) {
        // Roadmap 018/022: a `false` from a matcher that reads dependency
        // fields NONE of which are set is upstream's fail-closed branch
        // (`if (!sourceUrl) return false`), not a real mismatch — but it IS a
        // real (fail-closed) `false`, not a skip, so report it as "evaluated
        // false" and name the missing field(s) plus WHY Renovate treats that
        // as a non-match. Matchers that read nothing off the dependency
        // (matchJsonata) never take this path. Either way the rule still
        // fails to match, exactly as upstream.
        const failClosed = readFields.length > 0 && Object.keys(inputValues).length === 0;
        clauses.push({
          key: entry.key,
          value,
          state: failClosed ? "no-input" : "no-match",
          inputValues,
          readFields,
          ...(failClosed
            ? {
                note: `evaluated false — the simulated dependency has no ${humanFieldList(readFields)} (Renovate treats a missing value as a non-match)`,
              }
            : {}),
        });
        if (verdict === "matched") {
          verdict = "no-match";
        }
      } else {
        clauses.push({
          key: entry.key,
          value,
          state: "not-applicable",
          inputValues,
          readFields,
          note:
            "not applicable — the matcher returned null (it could not evaluate this clause), " +
            "so Renovate skips it and it does not affect whether the rule matches",
        });
      }
    } catch (err) {
      clauses.push({
        key: entry.key,
        value,
        state: "error",
        inputValues,
        readFields,
        note: `matcher threw: ${errorMessage(err)} — treated as not matching`,
      });
      if (verdict === "matched") {
        verdict = "no-match";
      }
    }
  }

  const ignored = Object.keys(rule).filter(
    (key) => (key.startsWith("match") || key.startsWith("exclude")) && !KNOWN_SELECTORS.has(key),
  );
  if (ignored.length > 0) {
    notes.push(
      `no matcher reads ${ignored.map((k) => `\`${k}\``).join(", ")} — Renovate strips such keys without ever matching on them`,
    );
  }

  return { index, verdict, clauses, notes };
}

/**
 * Keys whose value changed between two cumulative configs.
 *
 * `jsonEqual` is order-sensitive, so a merge that only reorders an object's
 * keys still reports the key as changed. That is pinned by
 * `simulate-package-rules.test.ts` (`diffKeys` → "reports a key whose object value was only REORDERED as
 * changed"), with the `jsonEqual` half in `json.test.ts`: `mergeChildConfig`
 * does not reorder keys in practice, and swapping in a structural `deepEqual`
 * is a behavior change that wants its own evidence.
 *
 * Exported for that test only — not on the barrel.
 */
export function diffKeys(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): MergedKey[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const merged: MergedKey[] = [];
  for (const key of keys) {
    if (!jsonEqual(before[key], after[key])) {
      merged.push({
        key,
        ...(key in before ? { before: before[key] } : {}),
        ...(key in after ? { after: after[key] } : {}),
      });
    }
  }
  return merged;
}

type RulesValidation = Awaited<ReturnType<typeof validateConfig>>;

/** Validation dominates a simulation's cost and depends only on the rules, so
 *  it runs once per array. Callers must not mutate a config they simulate. */
const rulesValidations = new WeakMap<object, RulesValidation>();

async function validateRules(packageRules: unknown): Promise<RulesValidation> {
  // A malformed (non-array) value may be a primitive, which a WeakMap rejects.
  const cacheKey = Array.isArray(packageRules) ? packageRules : undefined;
  const cached = cacheKey && rulesValidations.get(cacheKey);
  if (cached) {
    return cached;
  }
  const validation = await validateConfig("repo", { packageRules });
  if (cacheKey) {
    rulesValidations.set(cacheKey, validation);
  }
  return validation;
}

const UPDATE_TYPE_KEY_SET: ReadonlySet<string> = new Set(UPDATE_TYPE_KEYS);

/** `value` with repeated array entries dropped, at every depth. */
function withoutRepeats(value: unknown): unknown {
  if (Array.isArray(value)) {
    const seen = new Set<string>();
    return value.filter((item) => {
      const text = jsonText(item);
      return seen.has(text) ? false : seen.add(text);
    });
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withoutRepeats(item)]),
    );
  }
  return value;
}

/** Two merges of the same keys as one: the first `before`, the last `after`. */
function combineMerged(first: MergedKey[], second: MergedKey[]): MergedKey[] {
  const byKey = new Map(first.map((entry) => [entry.key, entry]));
  for (const entry of second) {
    const earlier = byKey.get(entry.key);
    byKey.set(entry.key, {
      key: entry.key,
      ...(earlier ? ("before" in earlier ? { before: earlier.before } : {}) : entry),
      ...("after" in entry ? { after: entry.after } : {}),
    });
  }
  return [...byKey.values()];
}

/** Keys a merge step never reports: the rule list itself, and the options
 *  Renovate resets to the manager's own values after the last rule. */
const UNTRACED_KEYS: ReadonlySet<string> = new Set(["packageRules", ...MANAGER_SCOPED_OPTIONS]);

type StepHead = Omit<MergeStep, "before" | "after" | "merged">;

/** Applies recorded changes to a config. */
function withChanges(config: Config, merged: readonly MergedKey[]): Config {
  const out = { ...config };
  for (const entry of merged) {
    if ("after" in entry) {
      out[entry.key] = entry.after;
    } else {
      delete out[entry.key];
    }
  }
  return out;
}

/**
 * Records the merge sequence as a reader should see it. The second pass repeats
 * most of the first: it appends the same `addLabels`/`description` entries again
 * and lets two rules overwrite each other with the same result. The raw config
 * keeps all of that; here only keys the pass changed in the end are recorded.
 */
class MergeTrace {
  readonly steps: MergeStep[] = [];
  /** The config after the last recorded step, without `packageRules`. */
  shown: Config;
  private readonly rules: Config;
  /** Second pass only: its steps, held back until {@link finish} knows the
   *  outcome, and the config they have led to so far. */
  private readonly again: { ruleIndex: number; merged: MergedKey[]; always: boolean }[] = [];
  private live: Config | undefined;
  private readonly repeated = new Set<string>();
  private emptyFlatten: MergeStep | undefined;

  constructor(config: Config) {
    const { packageRules, ...rest } = config;
    this.shown = rest;
    this.rules = "packageRules" in config ? { packageRules: snapshot(packageRules) } : {};
  }

  /** A first-pass rule: always a step, so "matched and changed nothing" shows. */
  rule(ruleIndex: number, after: Config): MergedKey[] {
    const merged = diffKeys(this.shown, after).filter((entry) => !UNTRACED_KEYS.has(entry.key));
    this.push({ kind: "rule", ruleIndex, pass: 1 }, merged);
    return merged;
  }

  /** The merge of the update-type block. Every flattening but the first of lock
   *  file maintenance (`pass` 1) is followed by the second pass. */
  flatten(updateType: string | undefined, after: Config, pass?: 1 | 2): MergedKey[] {
    const head: StepHead = {
      kind: "flatten",
      ...(updateType === undefined ? {} : { updateType }),
      ...(pass ? { pass } : {}),
    };
    const merged = (
      pass === 2 ? this.changes(this.shown, after) : diffKeys(this.shown, after)
    ).filter((entry) => !UNTRACED_KEYS.has(entry.key) && !UPDATE_TYPE_KEY_SET.has(entry.key));
    const before = this.shown;
    const next = withChanges(before, merged);
    if (pass !== 1) {
      dropBlocks(next);
      this.live = next;
    }
    const step = merged.length > 0 || pass !== 1 ? this.build(head, next, merged) : undefined;
    if (merged.length > 0 && step) {
      this.steps.push(step);
    } else if (UPDATE_TYPE_KEYS.some((key) => key in before)) {
      this.emptyFlatten = step;
    }
    this.shown = next;
    return merged;
  }

  /** A second-pass rule. `always`: the rule has no first-pass step. */
  ruleAgain(ruleIndex: number, after: Config, always: boolean): void {
    const live = this.live ?? this.shown;
    const merged = this.changes(live, after);
    this.again.push({ ruleIndex, merged, always });
    this.live = withChanges(live, merged);
  }

  /** Records the second pass; returns what each of its rules changed. */
  finish(): Map<number, MergedKey[]> {
    const changed = new Set(
      diffKeys(this.shown, this.live ?? this.shown).map((entry) => entry.key),
    );
    const byRule = new Map<number, MergedKey[]>();
    for (const { ruleIndex, merged, always } of this.again) {
      const kept = merged.filter((entry) => changed.has(entry.key));
      byRule.set(ruleIndex, kept);
      if (kept.length === 0 && !always) {
        continue;
      }
      if (this.emptyFlatten) {
        this.steps.push(this.emptyFlatten);
        this.emptyFlatten = undefined;
      }
      this.push({ kind: "rule", ruleIndex, pass: 2 }, kept);
    }
    return byRule;
  }

  /** `diffKeys` without the entries a second merge only repeats. */
  private changes(before: Config, after: Config): MergedKey[] {
    return diffKeys(before, after).flatMap((entry) => {
      if (UNTRACED_KEYS.has(entry.key) || UPDATE_TYPE_KEY_SET.has(entry.key)) {
        return [];
      }
      if (jsonEqual(withoutRepeats(entry.before), withoutRepeats(entry.after))) {
        this.repeated.add(entry.key);
        return [];
      }
      return "after" in entry && this.repeated.has(entry.key)
        ? [{ ...entry, after: withoutRepeats(entry.after) }]
        : [entry];
    });
  }

  private build(head: StepHead, after: Config, merged: MergedKey[]): MergeStep {
    return {
      ...head,
      before: { ...snapshot(this.shown), ...this.rules },
      after: { ...snapshot(after), ...this.rules },
      merged,
    };
  }

  private push(head: StepHead, merged: MergedKey[]): void {
    const next = withChanges(this.shown, merged);
    this.steps.push(this.build(head, next, merged));
    this.shown = next;
  }
}

/** Options Renovate never compiles, although a `…Template` twin exists. */
const LITERAL_FIELDS = ["replacementName", "replacementVersion"];

function noteLiteralTemplates(rule: Config, notes: string[]): void {
  for (const field of LITERAL_FIELDS) {
    const value = rule[field];
    if (isString(value) && value.includes("{{")) {
      notes.push(
        `\`${field}\` is a literal value, so Renovate keeps the \`{{…}}\` as text — use \`${field}Template\` to compile it`,
      );
    }
  }
}

/** The keys of a rule or an update-type block that Renovate discards. */
function discardedKeys(block: Config): string[] {
  const force = isPlainObject(block.force) ? block.force : {};
  return MANAGER_SCOPED_OPTIONS.filter((key) => key in block || key in force);
}

function discardedNote(block: Config, where: string): string[] {
  const keys = discardedKeys(block);
  return keys.length === 0
    ? []
    : [
        `Renovate ignores ${codeList(keys)} in ${where}, because it applies to the whole lock file — ` +
          "set it at the top level or in the manager's block",
      ];
}

/** Auto-replace extracts the file again and gives up on another depName. */
function noteAutoReplace(before: Config, after: Config, notes: string[]): void {
  const { manager } = after;
  if (
    isString(manager) &&
    before.depName !== after.depName &&
    !updateDependencyManagers.includes(manager)
  ) {
    notes.push(
      `overrideDepName changes the name to \`${String(after.depName)}\`, but the ${manager} manager writes updates ` +
        "with auto-replace, which compares it with the name in the file and fails. Use overridePackageName to " +
        "change only what is looked up",
    );
  }
}

/** Upstream's `applyPackageRules` merge tail for one matching rule. */
function mergeRule(current: Config, rawRule: Config, notes: string[]): Config {
  const config = { ...current };
  const toApply = removeMatchers(rawRule);
  noteLiteralTemplates(toApply, notes);
  notes.push(...discardedNote(toApply, "packageRules"));
  if (config.groupSlug && rawRule.groupName && !rawRule.groupSlug) {
    if (isString(rawRule.groupName)) {
      toApply.groupSlug = slugifyLite(rawRule.groupName);
      notes.push(
        "groupSlug derived from groupName with a simplified slugify (ASCII-equivalent to Renovate's)",
      );
    } else {
      // Upstream hands groupName straight to `slugify`, which throws on a
      // non-string; leave groupSlug alone instead of minting a wrong slug.
      notes.push(
        "groupName is not a string — no groupSlug derived (a real run's slugify would throw on it; validation flags the type)",
      );
    }
  }
  const force = isPlainObject(toApply.force) ? toApply.force : undefined;
  const configForce = isPlainObject(config.force) ? config.force : undefined;
  if (force?.enabled === false || (toApply.enabled === false && configForce?.enabled !== true)) {
    config.skipReason = "package-rules";
  }
  if ((force?.enabled || toApply.enabled) && config.skipReason !== "unknown-registry") {
    delete config.skipReason;
    delete config.skipStage;
  }
  if (isString(toApply.overrideDatasource) && toApply.overrideDatasource !== config.datasource) {
    config.datasource = toApply.overrideDatasource;
  }
  if (isString(toApply.overrideDepName) && toApply.overrideDepName !== config.depName) {
    config.depName = applyTemplate(toApply.overrideDepName, "overrideDepName", config, notes);
    noteAutoReplace(current, config, notes);
  }
  if (isString(toApply.overridePackageName) && toApply.overridePackageName !== config.packageName) {
    config.packageName = applyTemplate(
      toApply.overridePackageName,
      "overridePackageName",
      config,
      notes,
    );
  }
  if (isString(toApply.sourceUrl)) {
    toApply.sourceUrl = applyTemplate(toApply.sourceUrl, "sourceUrl", config, notes);
  }
  delete toApply.overrideDatasource;
  delete toApply.overrideDepName;
  delete toApply.overridePackageName;
  return mergeChildConfig(config, toApply) as Config;
}

function hasEntries(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

/** One pass of upstream's `applyPackageRules`: each rule is matched against the
 *  config as the rules before it left it. */
async function runPass(
  input: Config,
  trace: MergeTrace,
  /** The first pass's rows, when this is the second one. */
  earlier?: readonly RuleEvaluation[],
): Promise<{ config: Config; rules: RuleEvaluation[] }> {
  const { packageRules, ...rest } = input;
  let config: Config = rest;
  const packageRuleList: unknown[] = Array.isArray(packageRules) ? packageRules : [];
  const rules: RuleEvaluation[] = [];
  for (const [index, rawRule] of packageRuleList.entries()) {
    if (!isPlainObject(rawRule)) {
      rules.push({
        index,
        verdict: "no-match",
        clauses: [],
        notes: ["not an object — ignored by the simulator (validation flags it)"],
      });
      continue;
    }
    const evaluation = await evaluateRule(index, config, rawRule);
    rules.push(evaluation);
    if (evaluation.verdict !== "matched") {
      continue;
    }
    config = mergeRule(config, rawRule, evaluation.notes);
    if (earlier) {
      trace.ruleAgain(index, config, earlier[index]?.verdict !== "matched");
    } else {
      evaluation.merged = trace.rule(index, config);
    }
  }
  if (
    config.skipReason === "unknown-registry" &&
    (hasEntries(config.registryUrls) || hasEntries(config.defaultRegistryUrls))
  ) {
    delete config.skipReason;
    delete config.skipStage;
  }
  if (config.packageRules) {
    config.packageRules = packageRuleList.concat(config.packageRules);
  } else if ("packageRules" in input) {
    config.packageRules = packageRules;
  }
  return { config, rules };
}

/** One row per rule out of its two evaluations. */
function combinePasses(first: RuleEvaluation | undefined, second: RuleEvaluation): RuleEvaluation {
  if (!first) {
    return {
      ...second,
      notes: [
        "nested `packageRules` entry — Renovate appends it to the rule list and evaluates it in the second pass only",
        ...second.notes,
      ],
    };
  }
  const row = first.verdict === "matched" ? first : second;
  const notes = [...new Set([...first.notes, ...second.notes])];
  if (first.verdict === "matched" && second.verdict !== "matched") {
    const failing = second.clauses.filter(isFailingClause).map((clause) => `\`${clause.key}\``);
    notes.push(
      `matched only in the first of Renovate's two passes over the rules; ${failing.join(", ")} ` +
        "no longer matches in the second one. What the rule set in the first pass stays",
    );
  } else if (first.verdict !== "matched" && second.verdict === "matched") {
    notes.push(
      "matched only in the second of Renovate's two passes over the rules, against the config the first pass produced",
    );
  } else if (second.merged && second.merged.length > 0) {
    notes.push(
      `set ${second.merged.map((entry) => `\`${entry.key}\``).join(", ")} again in the second pass: ` +
        "Renovate evaluates all rules once more after it merges the update-type block",
    );
  }
  return {
    ...row,
    notes,
    ...(first.merged || second.merged
      ? { merged: combineMerged(first.merged ?? [], second.merged ?? []) }
      : {}),
  };
}

function combineRules(
  first: readonly RuleEvaluation[],
  second: readonly RuleEvaluation[],
  mergedAgain: ReadonlyMap<number, MergedKey[]>,
): RuleEvaluation[] {
  return second.map((evaluation, index) => {
    const merged = mergedAgain.get(index);
    return combinePasses(first[index], merged ? { ...evaluation, merged } : evaluation);
  });
}

/** The update-type blocks on `config`, and which of them differ from Renovate's
 *  own defaults — see {@link FlattenResult.authoredBlocks}. */
function collectBlocks(
  config: Config,
  defaults: Config,
): Pick<FlattenResult, "blocks" | "authoredBlocks"> {
  const blocks: Record<string, Config> = {};
  const authoredBlocks: string[] = [];
  for (const key of UPDATE_TYPE_KEYS) {
    const block = config[key];
    if (!isPlainObject(block)) {
      continue;
    }
    blocks[key] = block;
    // A key the defaults do not define is authored as soon as it has content.
    if (!jsonEqual(block, isPlainObject(defaults[key]) ? defaults[key] : {})) {
      authoredBlocks.push(key);
    }
  }
  return { blocks, authoredBlocks };
}

function mergeBlock(config: Config, updateType: string | undefined): Config {
  const block = updateType === undefined ? undefined : config[updateType];
  return isPlainObject(block) ? (mergeChildConfig(config, block) as Config) : { ...config };
}

function dropBlocks(config: Config): void {
  for (const key of UPDATE_TYPE_KEYS) {
    delete config[key];
  }
}

interface Sequence {
  config: Config;
  /** What the first pass produced. */
  first: Config;
  rules: RuleEvaluation[];
  flattened: FlattenResult;
}

/** Upstream `flattenUpdates` for one update: rules, block, rules. */
async function runUpdate(input: Config, defaults: Config, trace: MergeTrace): Promise<Sequence> {
  const first = await runPass(input, trace);
  // Read after the rules, as upstream does: a rule may change the update type.
  const updateType = isString(first.config.updateType) ? first.config.updateType : undefined;
  const collected = collectBlocks(first.config, defaults);
  const flattened = mergeBlock(first.config, updateType);
  dropBlocks(flattened);
  const merged = trace.flatten(updateType, flattened);
  const second = await runPass(flattened, trace, first.rules);
  return {
    config: second.config,
    first: first.config,
    rules: combineRules(first.rules, second.rules, trace.finish()),
    flattened: { updateType, merged, ...collected },
  };
}

/** Upstream `flattenUpdates` for lock file maintenance: block, rules, block, rules. */
async function runLockFileMaintenance(
  input: Config,
  defaults: Config,
  trace: MergeTrace,
): Promise<Sequence> {
  const updateType = "lockFileMaintenance";
  const base = { ...mergeBlock(input, updateType), updateType };
  const mergedFirst = trace.flatten(updateType, base, 1);
  const first = await runPass(base, trace);
  const collected = collectBlocks(first.config, defaults);
  const again = mergeBlock(first.config, updateType);
  const mergedSecond = trace.flatten(updateType, again, 2);
  const second = await runPass(again, trace, first.rules);
  dropBlocks(second.config);
  return {
    config: second.config,
    first: first.config,
    rules: combineRules(first.rules, second.rules, trace.finish()),
    flattened: { updateType, merged: combineMerged(mergedFirst, mergedSecond), ...collected },
  };
}

/** Keys a rule wrote after the update-type block had set them. */
export function keysSetAfterBlock(flattened: FlattenResult, steps: readonly MergeStep[]): string[] {
  const later = new Set(
    steps
      .slice(steps.findLastIndex((step) => step.kind === "flatten") + 1)
      .flatMap((step) => step.merged.map((entry) => entry.key)),
  );
  return flattened.merged.map((entry) => entry.key).filter((key) => later.has(key));
}

/** `shown` decides whether the update is raised, `raw` is what templates read. */
async function branchOf(
  shown: Config,
  raw: Config,
  rangeStrategy: string | undefined,
  notes: string[],
): Promise<SimulatedBranch | undefined> {
  if (shown.enabled === false || shown.skipReason !== undefined) {
    return undefined;
  }
  const { currentValue, newValue } = raw;
  const lockfileOnly =
    rangeStrategy === "update-lockfile" && isString(newValue) && currentValue === newValue;
  try {
    return await simulateBranch(raw, lockfileOnly);
  } catch (err) {
    notes.push(`no branch name: a real Renovate run would throw here (${errorMessage(err)})`);
    return undefined;
  }
}

/** The options of the config that the alert's `force` replaced. */
function replacedOptions(
  ordinary: Config,
  { config, force, defaults }: { config: Config; force: Config; defaults: Config },
): string[] {
  return Object.keys(force).filter(
    (key) =>
      !isNullOrUndefined(ordinary[key]) &&
      !jsonEqual(ordinary[key], defaults[key]) &&
      !jsonEqual(ordinary[key], config[key]),
  );
}

/** Upstream `applyVulnerabilityConcurrentLimits`. */
function applyAlertLimits(config: Config, shown: Config): void {
  const alerts = config.vulnerabilityAlerts;
  if (config.isVulnerabilityAlert !== true || !isPlainObject(alerts)) {
    return;
  }
  for (const key of ["prConcurrentLimit", "branchConcurrentLimit"]) {
    if (alerts[key] !== undefined) {
      config[key] = alerts[key];
      shown[key] = alerts[key];
    }
  }
}

function withRule(config: Config, rule: Config): Config {
  const rules: unknown[] = Array.isArray(config.packageRules) ? config.packageRules : [];
  return { ...config, packageRules: [...rules, rule] };
}

/** Names the synthetic rule and says what it did to the user's options. */
function describeAlert(row: RuleEvaluation | undefined, replaced: readonly string[]): string[] {
  if (!row) {
    return [];
  }
  row.synthetic = true;
  row.notes.push(
    "not in your config: Renovate builds this rule from the vulnerability alert, and its `force` holds `vulnerabilityAlerts`",
  );
  if (row.verdict !== "matched") {
    return [
      `the rule Renovate builds from the alert (packageRules[${row.index}]) does not match this update, ` +
        "so it stays an ordinary update",
    ];
  }
  return [
    `simulated as a security update: packageRules[${row.index}] is the rule Renovate builds from the alert, not one of yours. ` +
      (replaced.length > 0
        ? `Its \`force\`, which is \`vulnerabilityAlerts\`, replaced ${codeList(replaced)}; to change them for ` +
          "security updates, set them in `vulnerabilityAlerts`"
        : "It replaced none of the options your config sets"),
    "which version Renovate would select for the fix was not simulated; the update is taken as given",
  ];
}

async function execute(input: SimulationInput): Promise<SimulationResult> {
  if (MATCHER_TABLE.length !== packageRuleMatchers.length) {
    throw new Error(
      `Renovate ships ${packageRuleMatchers.length} package-rule matchers but the simulator knows ${MATCHER_TABLE.length}`,
    );
  }
  const { vulnerability, ...ordinaryDep } = input.dep;
  const ordinary =
    vulnerability && input.dep.updateType !== "lockFileMaintenance"
      ? await execute({ config: input.config, dep: ordinaryDep })
      : undefined;
  try {
    memCache.init();
    GlobalConfig.set({} as Parameters<typeof GlobalConfig.set>[0]);

    const maintenanceOnly =
      input.dep.updateType === "lockFileMaintenance" ? maintenanceDescriptor(input.dep) : undefined;
    const dep = maintenanceOnly?.dep ?? input.dep;
    const { fields, notes } = buildDepFields(dep);
    notes.push(...(maintenanceOnly?.notes ?? []));
    const updateType = isString(fields.updateType) ? fields.updateType : undefined;
    // `flattenUpdates` sets `isMajor` and the like before the rules run.
    const depFields: Config = updateType
      ? { ...fields, [`is${updateType.charAt(0).toUpperCase()}${updateType.slice(1)}`]: true }
      : fields;
    const alert =
      vulnerability && ordinary ? alertRule(input.config, depFields, vulnerability) : undefined;
    notes.push(...(alert?.notes ?? []));
    const authored = alert?.rule ? withRule(input.config, alert.rule) : input.config;
    const base = baseConfig(authored, depFields);
    const inputConfig = base.config;
    const defaults = baseConfig(getDefaultConfig() as Config, depFields).config;
    notes.push(...base.notes);

    const errors: ValidationMessage[] = [];
    const warnings: ValidationMessage[] = [];
    if (input.config.packageRules !== undefined) {
      const validation = await validateRules(input.config.packageRules);
      errors.push(...validation.errors);
      warnings.push(...validation.warnings);
    }

    const trace = new MergeTrace(inputConfig);
    const isMaintenance = updateType === "lockFileMaintenance";
    const { config, first, rules, flattened } = await (isMaintenance
      ? runLockFileMaintenance(inputConfig, defaults, trace)
      : runUpdate(inputConfig, defaults, trace));

    if (rules.some((rule) => rule.verdict === "not-simulated")) {
      notes.push(
        "a real Renovate run would abort with MISSING_API_CREDENTIALS on the first matchConfidence rule — " +
          "such rules are reported as not simulated and never merge here",
      );
    }
    if (flattened.merged.length > 0 && flattened.updateType) {
      const overwritten = keysSetAfterBlock(flattened, trace.steps);
      notes.push(
        `update-type flattening merged the \`${flattened.updateType}\` block up into the config: ` +
          codeList(flattened.merged.map((entry) => entry.key)) +
          (overwritten.length > 0
            ? `. Matching rules then set ${codeList(overwritten)} again, because Renovate evaluates ` +
              "the rules a second time after this merge"
            : ""),
      );
    }

    if (config.packageName !== first.packageName) {
      notes.push(
        `Renovate evaluates the rules once before the lookup, so it looks the package up as \`${String(first.packageName)}\`. ` +
          `The later passes change packageName again, to \`${String(config.packageName)}\``,
      );
    }

    for (const key of MANAGER_SCOPED_OPTIONS) {
      if (key in config || key in inputConfig) {
        config[key] = inputConfig[key];
      }
    }
    const block = updateType === undefined ? undefined : flattened.blocks[updateType];
    notes.push(...discardedNote(block ?? {}, `the \`${String(updateType)}\` block`));

    const finalDependencyConfig = { ...trace.shown };
    // Patterns of the manager, not a setting of this update.
    delete finalDependencyConfig.managerFilePatterns;
    for (const [key, value] of Object.entries(base.synthetic)) {
      if (key in finalDependencyConfig && jsonEqual(finalDependencyConfig[key], value)) {
        delete finalDependencyConfig[key];
      }
    }
    if (isString(depFields.manager) && inputConfig.enabled === false) {
      finalDependencyConfig.enabled = false;
      notes.push(
        `\`enabled\` is false for the ${depFields.manager} manager before the rules run, so Renovate does not ` +
          "extract its files, and no rule can enable an update of it",
      );
    }
    if (alert?.rule && ordinary) {
      const force = isPlainObject(alert.rule.force) ? alert.rule.force : {};
      const row = rules[ruleCount(input.config)];
      const replaced = replacedOptions(ordinary.finalDependencyConfig, { config, force, defaults });
      applyAlertLimits(config, finalDependencyConfig);
      notes.push(...describeAlert(row, replaced));
    }
    const maintenance = inputConfig.lockFileMaintenance;
    if (isMaintenance && isPlainObject(maintenance) && !maintenance.enabled) {
      finalDependencyConfig.enabled = false;
      notes.push(
        "`lockFileMaintenance.enabled` is not true on the config itself, so Renovate never creates this " +
          "update — it checks that before it evaluates packageRules, and no rule can enable it",
      );
    }

    notes.push(...effectNotes(finalDependencyConfig, dep, trace.steps));
    const strategy = effectiveRangeStrategy(finalDependencyConfig, dep);
    const branch = await branchOf(finalDependencyConfig, config, strategy?.effective, notes);
    if (branch && dep.pending) {
      const filter = config.internalChecksFilter ?? "strict";
      const noAge = config.isVulnerabilityAlert === true && !config.minimumReleaseAge;
      branch.pending = filter === "strict" && !noAge;
      notes.push(
        noAge
          ? "`pending` ignored: `minimumReleaseAge` is unset for this security update, so nothing holds it back"
          : branch.pending
            ? "the update is pending: Renovate does not create its branch until minimumReleaseAge has passed, " +
              "unless the branch also holds an update that is not pending"
            : `\`internalChecksFilter\` is \`${String(filter)}\`, so Renovate creates the branch although the update is pending`,
      );
    }

    return {
      rules,
      // Descriptive, and deliberately computed here rather than per row: the
      // views that would show it are the views that filter those rows away.
      missingInputs: summarizeMissingInputs(
        isMaintenance ? rules.filter((rule) => !readsDependency(rule)) : rules,
      ),
      evaluationErrors: summarizeEvaluationErrors(rules),
      rawFinalConfig: config,
      finalDependencyConfig,
      flattened,
      layers: base.layers,
      mergeSteps: trace.steps,
      ...(strategy ? { effectiveRangeStrategy: strategy } : {}),
      ...(branch ? { branch } : {}),
      errors,
      warnings,
      notes,
    };
  } finally {
    GlobalConfig.reset();
    memCache.reset();
  }
}
