import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  computeRuleProvenance,
  type DependencyDescriptor,
  optionsSourceUrl,
  type ResolvedConfigMode,
  renovateVersion,
  type RuleAttribution,
  runPipeline,
  type TraceResult,
  type ValidationMessage,
} from "@renovate-config-debugger/engine";
import {
  type SourceFilter,
  validatedConfigOf,
  type VerdictFilter,
} from "@renovate-config-debugger/app/headless";
import pkg from "../../package.json";
import { errorMessage } from "@renovate-config-debugger/engine/errors";
import type { CliIo } from "../io";
import { preview } from "../output";
import { buildRuleView } from "../rule-view";
import { digestPayload } from "../projections/digest";
import {
  CONFIG_SCOPES,
  configKeyIndex,
  type ConfigScope,
  projectConfig,
} from "../projections/config-view";
import {
  describeMessage,
  describeQuote,
  type MessageSeverity,
  type RuleCrossLink,
  ruleCrossLink,
  repoStageMessage,
} from "../projections/messages";
import { COMPARE_DETAIL, SIMULATE_DETAIL, simulationPayload } from "../projections/simulate";
import { re2Note } from "../projections/extract";
import { entryView, indexView } from "../projections/provenance";
import { RULE_DIGEST_PLANS } from "../projections/rule-provenance";
import { askCompare } from "../questions/compare";
import { askDatasourceFacts } from "../questions/datasource-facts";
import { datasourceNameNotes } from "../questions/datasource-names";
import { finishDescriptor } from "../questions/dependency";
import { askExtraction } from "../questions/extract";
import { askGroup, type GroupUpdate } from "../questions/group";
import { askOptionDocs, collapseManagers } from "../questions/option-docs";
import { postUpgradeNotes } from "../questions/post-upgrade";
import { buildPipelineInput } from "../questions/pipeline";
import { askProvenance } from "../questions/provenance";
import { askResolved } from "../questions/resolved";
import { askRendered, type SimulatedUpdate } from "../questions/render";
import { askSimulation, requireFinalConfig } from "../questions/simulate";
import { askVersions } from "../questions/versions";
import {
  BODIES,
  bodyOf,
  DEFAULT_TREE_DEPTH,
  findNode,
  parseBody,
  searchNodes,
  treeStatsOf,
  viewOf,
} from "../projections/tree";
import { DEFAULT_LIMIT, MAX_CONTEXT, MAX_LIMIT, searchSource } from "../questions/source-search";
import { askVersionGaps, parseTargetVersion } from "../questions/version-gaps";
import { loadPackageRef } from "../generated-data";
import { loadRenovateSource } from "../renovate-source";
import { resolveRunAuth, wouldRefuse } from "../run-input";
import { fitsBudget, textResult } from "./result";
import { type HeldRun, RunStore } from "./run-store";
import { installZodLocale } from "./zod-locale";

/**
 * Roadmap 060: the same answers as the subcommands, over MCP.
 *
 * No new functionality — every tool below is a projection module the CLI
 * already uses — so the justification is purely interaction economics: the
 * engine boots once, and `run_config` HOLDS the trace so the drill-down tools
 * query one consistent run instead of re-resolving (and re-fetching remote
 * presets) per question. Only the module graph is amortized across runs;
 * renovate's own preset cache is memCache, which the pipeline initializes and
 * resets per run, so a SECOND `run_config` refetches everything.
 *
 * The tool descriptions carry the domain hints an agent would otherwise learn
 * the hard way — above all: preset-node bodies are large, query one node at a
 * time.
 *
 * Nothing below is era-aware, deliberately: `../commands/mcp` hands this
 * function to the SDK's stdio entry as a factory, and the entry pins one
 * instance per connection to either the 2026-07-28 protocol or the legacy
 * 2025-era handshake. These registrations serve both unchanged.
 *
 * Three protocol details this file takes seriously:
 *
 * - Handlers run CONCURRENTLY. Nothing here mutates shared state except the
 *   run store; the credentials a run may use travel ON the pipeline input
 *   (`presetAuth`), because installing them in the engine's module state from
 *   here would let one run's tokens ride along on another run's fetches.
 * - Input schemas are STRICT. A silently stripped typo gives the agent no
 *   signal; a validation error naming the unknown key lets it self-correct.
 * - Annotations are hints a client trusts by default only in their
 *   worst-case reading, so every tool declares them: read-only,
 *   non-destructive, and open-world only where a run can fetch a remote
 *   preset.
 */

/** Same args + same held run = same answer. */
const HELD_RUN_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/**
 * What to do when an answer did not fit the budget (see `./result`): the
 * narrowing THIS tool takes, named. "Output truncated" tells an agent nothing
 * it can act on.
 */
const HINTS = {
  finalConfig:
    "the effective config is too large to return whole — pass `keys: [...]` for the options you care about, ask get_provenance for one `key`, or get_resolved_config for the document without the defaults.",
  tree: "the tree is too large at this depth — lower `depth`, pass a `query`, or query one node with get_preset_node.",
  node: "this node's body is too large to return whole — ask for a deeper child instead, or omit `body` and read the contribution stats.",
  provenance:
    "this key's override chain is too large to return whole — the layers that contributed are listed; ask get_preset_node for the body of the one you care about.",
  resolved:
    'the resolved document is too large to return whole — try mode "keep-internal" without includeDefaults, or read one preset\'s contribution with get_preset_node.',
  simulate:
    'this config has too many packageRules to report whole — the omission is marked; at `detail: "full"` drop back to `detail: "verdict"` (the merge trace is the bulk of the payload), otherwise drop back to the default `verdict: "notable"` (or `rule: N` for one row), pass `keys: [...]` for the options you care about (they apply at `detail: "verdict"`), or narrow the dependency (a datasource, a depType) so fewer rules report `no-input`.',
  group:
    "this tally is too large to return whole — call again with fewer `deps` (the tally is over the list you supply), or ask simulate one dep at a time for a member's rule evidence; `updates`, `size` and `wouldForm` are computed before any elision, so only the member listings were shortened.",
  compare:
    "the comparison is too large to return whole — pass `keys: [...]` for the options you care about, narrow the dependency, or ask simulate for one side at a time.",
  versions: "too many candidates to answer for at once — pass fewer `candidates`.",
  optionDocs: "too many options matched — search for a longer substring.",
  source: "too much code to return whole — lower `context` or `limit`, or narrow `path`.",
  extract:
    "this file's extraction is too large to return whole — pass `manager` so only one " +
    "claimant's section is returned, or only the part of the file you are asking about.",
} as const;

const RUN_ID = z.string().describe("A runId returned by run_config.");

const INSTRUCTIONS =
  "Debug one Renovate config at a time. Call run_config FIRST: it resolves the config the way " +
  "Renovate would and returns a runId plus a small summary — `accepted` is the validation " +
  "verdict, `errors`/`warnings` are Renovate's own messages, `digest` is the orientation " +
  "paragraph. Every other tool takes that runId and queries the HELD run, so the whole session " +
  "describes one resolution instead of re-resolving per question. Then drill down ONE question " +
  "at a time: get_provenance with a key for 'who set this value', get_preset_tree and " +
  "get_preset_node for what `extends` expanded into (preset bodies are large — one node per " +
  "call), get_option_docs instead of recalling option semantics, which change between Renovate " +
  "releases. simulate answers in one sentence (`verdict.text`) before the evidence, scoped to the " +
  "rules that acted; simulate_group tallies SEVERAL updates into the branches they would form; " +
  "every answer states what its view withheld and the " +
  "parameter that returns it, so read `notes` before you conclude anything is absent. " +
  "extract_deps lists what Renovate extracts from a file; a runId applies that config's managers. " +
  "check_versions filters versions you name as Renovate would. " +
  "Before you propose an edit, prove it: run_config the edited text and " +
  "compare_simulations the two runs against the same dependency. Everything here is read-only.";

function errorResult(err: unknown) {
  return {
    content: [{ type: "text" as const, text: errorMessage(err) }],
    isError: true,
  };
}

/**
 * The slice of the SDK's handler context this file reads. Narrow on purpose:
 * a structural subset keeps the handlers assignable on both protocol eras.
 */
export interface ToolContext {
  mcpReq: { signal: AbortSignal };
}

class CancelledError extends Error {
  constructor() {
    super("the client cancelled this request");
  }
}

/**
 * The client sent `notifications/cancelled`; the SDK aborted the signal and
 * will drop whatever we answer.
 *
 * Checked twice — on entry, and again immediately before an engine call — for
 * a reason the abort alone does not cover: engine work is SERIALIZED through
 * one queue, so a cancelled call that still enqueues does not merely waste
 * its own time, it holds up every question asked after it. Renovate's config
 * modules are synchronous and stateful, so a run already inside them cannot be
 * interrupted; not starting one is the whole of what is achievable.
 */
function throwIfCancelled(ctx: ToolContext | undefined): void {
  if (ctx?.mcpReq.signal.aborted) {
    throw new CancelledError();
  }
}

/**
 * Every tool answers or explains itself; nothing throws across the wire.
 * `hint` names the narrowing to apply when this tool's answer is too large to
 * return whole (see `./result`).
 */
function answer<Args>(
  // `unknown` covers a promise too — every result is awaited below.
  fn: (args: Args, ctx: ToolContext) => unknown,
  hint?: string,
): (args: Args, ctx: ToolContext) => Promise<ReturnType<typeof textResult>> {
  return async (args: Args, ctx: ToolContext) => {
    try {
      throwIfCancelled(ctx);
      return textResult(await fn(args, ctx), hint);
    } catch (err) {
      return errorResult(err);
    }
  };
}

/**
 * The dependency, as strict as the simulator's own descriptor: a typo'd field
 * is a validation error naming the key, not a matcher that quietly reports
 * `no-input` because nothing it reads was ever set.
 *
 * `satisfies Record<keyof DependencyDescriptor, …>` is the invariant, and it is
 * about KEY COVERAGE only: a field added to the engine descriptor is a compile
 * error here, not a key `strictObject` silently rejects. The value types
 * deliberately differ — `updateType` is an enum here and a `string` upstream.
 *
 * The CLI reports the same typo as a note instead of rejecting it: a person
 * editing a `--dep` literal can read the note and retry, while a model that
 * gets an error naming the key retries with the key fixed.
 */
const DEP = z
  .strictObject({
    depName: z.string().optional(),
    packageName: z.string().optional(),
    datasource: z.string().optional(),
    manager: z.string().optional(),
    depType: z.string().optional(),
    depTypes: z.array(z.string()).optional(),
    packageFile: z.string().optional(),
    currentValue: z.string().optional(),
    currentVersion: z.string().optional(),
    lockedVersion: z.string().optional(),
    newValue: z.string().optional(),
    newVersion: z.string().optional().describe("The version a range in newValue stands for."),
    newName: z.string().optional().describe("The package a replacement update switches to."),
    newMajor: z
      .number()
      .optional()
      .describe("Read by branch names; derived from newVersion or newValue when omitted."),
    newMinor: z.number().optional(),
    sharedVariableName: z
      .string()
      .optional()
      .describe("The property several dependencies take their version from (maven, gradle)."),
    updateType: z
      .enum([
        "major",
        "minor",
        "patch",
        "pin",
        "digest",
        "pinDigest",
        "lockFileMaintenance",
        "lockfileUpdate",
        "rollback",
        "bump",
        "replacement",
      ])
      .optional(),
    isBump: z.boolean().optional(),
    isBreaking: z.boolean().optional(),
    pending: z
      .boolean()
      .optional()
      .describe(
        "The update is still held back by minimumReleaseAge (internalChecksFilter strict).",
      ),
    vulnerability: z
      .strictObject({ fixedVersion: z.string().min(1), source: z.enum(["osv", "github"]) })
      .optional()
      .describe(
        "Simulate the update as the fix of a known vulnerability: adds the rule Renovate builds " +
          "from the alert. `osv` is osvVulnerabilityAlerts, `github` a Dependabot alert.",
      ),
    versioning: z.string().optional(),
    sourceUrl: z.string().optional(),
    registryUrls: z.array(z.string()).optional(),
    categories: z.array(z.string()).optional(),
    lockFiles: z.array(z.string()).optional(),
    repository: z.string().optional(),
    baseBranch: z.string().optional(),
    currentVersionTimestamp: z.string().optional(),
    mergeConfidenceLevel: z.string().optional(),
  } satisfies Record<keyof DependencyDescriptor, z.ZodType>)
  .describe(
    "The hypothetical update. Every field is optional; a matcher whose fields you left unset " +
      "reports `no-input` instead of passing. updateType is derived from currentValue/newValue " +
      "when you omit it. Unknown fields are rejected.",
  )
  // One `$defs.dependency` entry plus `$ref`s instead of the schema inlined
  // per property: `extractDefs` lifts any schema carrying `id` metadata, which
  // is the only dedup the SDK's conversion leaves reachable. Serialization
  // only — validation, and the strictness above, are untouched.
  .meta({ id: "dependency" });

type DepInput = z.infer<typeof DEP>;

/**
 * The rule-list scoping facets, shared with `rcd simulate --verdict/--source`
 * and the web app's rules drawer (both go through `buildRuleView`). The
 * literals are spelled out for zod; `satisfies` keeps them from drifting ahead
 * of the app's `VerdictFilter`/`SourceFilter` unions.
 */
const RULE_VERDICT = z
  .enum([
    "notable",
    "all",
    "matched",
    "no-input",
    "no-match",
    "error",
  ] satisfies readonly VerdictFilter[])
  .optional()
  .describe(
    "Scope the returned rules by verdict. `notable` is the DEFAULT: the rows that acted or " +
      "could not be decided — matched, not-simulated, and the ones the tool could not evaluate. " +
      "`all` returns every row (~700 on a `config:recommended` run, which the transport then " +
      "elides), `matched` only what fired, `no-input` the ones your `dep` left undecidable, " +
      "`no-match` a genuine mismatch, `error` the ones a matcher threw on. Every answer states " +
      "what its view withheld in `ruleFilter`.",
  );
const RULE_SOURCE = z
  .enum(["all", "repo", "presets"] satisfies readonly SourceFilter[])
  .optional()
  .describe(
    "Scope the returned rules by origin: `repo` (rules your config wrote) or `presets` " +
      "(rules `extends` pulled in). Omit for all.",
  );

/** The dependency descriptor, with `updateType` derived the way a real lookup
 *  would when the caller did not set it — the same finishing `--dep` gets. */
function toDependency(dep: DepInput): DependencyDescriptor {
  return finishDescriptor(dep);
}

/** The run's effective config, or the reason there is none — the guard and
 *  both its spellings live in `questions/simulate`. */
function finalConfigOf(run: HeldRun): Record<string, unknown> {
  return requireFinalConfig(run.result.finalConfig, "mcp", run.runId);
}

function simulateRun(run: HeldRun, dep: DepInput, ctx: ToolContext): Promise<SimulatedUpdate> {
  const finalConfig = finalConfigOf(run);
  throwIfCancelled(ctx);
  return askSimulation({
    finalConfig,
    dep: toDependency(dep),
    transport: "mcp",
    signal: ctx.mcpReq.signal,
  });
}

/**
 * Roadmap 070: the two config-projection parameters, spelled the same on every
 * tool that answers with a config document. The DEFAULT differs per tool, and
 * deliberately — see `get_final_config` and `simulate` below.
 */
const CONFIG_KEYS = z
  .array(z.string())
  .optional()
  .describe(
    'Only these TOP-LEVEL config options, e.g. ["automerge", "labels"] (no dot paths — the ' +
      "same `key` get_provenance takes). It only ever narrows: a key `configScope` removed is " +
      'not resurrected, it comes back in `configView.withheld` with reason "global-only".',
  );

const CONFIG_SCOPE = z
  .enum(CONFIG_SCOPES)
  .optional()
  .describe(
    "Which CLASS of config key to report: `package-rules` drops the ~110 globalOnly options no " +
      "packageRule can read or write, `full` keeps everything. The answer always states which " +
      "one produced it, in `configView`.",
  );

/** One attribution per held run, not one per message: computing it walks the
 *  whole preset tree (~1,076 nodes on a `config:recommended` run), and most
 *  messages never name a `packageRules[N]`. The box is load-bearing —
 *  `computeRuleProvenance` legitimately answers `undefined`, and a bare
 *  truthiness memo would re-walk the tree per message for exactly those runs. */
const ruleAttributions = new WeakMap<TraceResult, { value: RuleAttribution[] | undefined }>();

function ruleAttributionOf(result: TraceResult): RuleAttribution[] | undefined {
  let entry = ruleAttributions.get(result);
  if (!entry) {
    entry = { value: computeRuleProvenance(result) };
    ruleAttributions.set(result, entry);
  }
  return entry.value;
}

/**
 * The `packageRules[N]` cross-link for one of a run's own messages, or nothing.
 *
 * Two guards, both roadmap 071: the message must come from the `validate`
 * stage — the global and inherited layers validate their own documents into
 * the same `errors`/`warnings` arrays, and their indexes address a different
 * array — and the run must be attributable at all. The attribution itself is
 * memoized per run, since this is called once per message.
 */
function ruleLinkOf(run: HeldRun, message: ValidationMessage): RuleCrossLink | undefined {
  if (!repoStageMessage(run.result, message)) {
    return undefined;
  }
  return ruleCrossLink(message, "repo", ruleAttributionOf(run.result));
}

/** Each validator message with the position `explain_message` addresses it by.
 *  The array's own index is NOT that position: a large answer is elided
 *  structurally (see ./result), which drops elements out of the middle. */
function withIndex(run: HeldRun, messages: readonly ValidationMessage[]) {
  return messages.map((message, index) => {
    const rule = ruleLinkOf(run, message);
    return { index, ...message, ...(rule ? { rule } : {}) };
  });
}

const MESSAGES_NOTE =
  "explain_message takes these by POSITION — pass this runId with errorIndex/warningIndex (the " +
  "`index` on each message) rather than re-typing the text; a re-typed message that does not " +
  "match the run exactly comes back with severity null.";

/**
 * The retention facts, stated on every `run_config` answer (replay-04): the
 * store is a small LRU, and both expert sessions lost their baseline runId to
 * it mid-comparison — the policy must be visible BEFORE the eviction, not only
 * in the error after it. `runIds` is oldest-first, so the first listed is the
 * next to go.
 */
function heldView(store: RunStore) {
  const runIds = store.heldIds();
  return {
    runIds,
    limit: store.limit,
    ...(runIds.length >= store.limit
      ? {
          note:
            `at capacity — the server holds the ${store.limit} most recently used runs, and ` +
            `the next run_config evicts ${runIds[0]}. An evicted runId just needs a fresh ` +
            "run_config of the same content.",
        }
      : {}),
  };
}

function runSummary(run: HeldRun, notes: string[], store: RunStore) {
  const { result, facts } = run;
  const payload = digestPayload(result, facts);
  // Patterns this run accepted and Renovate would not: `accepted` cannot say so.
  const dialect = re2Note(result.finalConfig ?? {});
  const stats = result.presetTree ? treeStatsOf(result).stats : null;
  return {
    runId: run.runId,
    renovateVersion: result.renovateVersion,
    accepted: payload.accepted,
    digest: payload.digest,
    stageStatus: result.stageStatus,
    errors: withIndex(run, result.errors),
    warnings: withIndex(run, result.warnings),
    ...(result.errors.length + result.warnings.length > 0 ? { messagesNote: MESSAGES_NOTE } : {}),
    presetErrors: facts.presetErrors.map((event) => event.title),
    treeSummary: stats?.summary ?? null,
    held: heldView(store),
    ...(notes.length + dialect.length > 0 ? { notes: [...notes, ...dialect] } : {}),
  };
}

const sameMessage = (candidate: ValidationMessage, message: string, topic?: string): boolean =>
  candidate.message === message && (topic === undefined || candidate.topic === topic);

/**
 * Which list the message came from. A warning explained as an error is a
 * misreport an agent then acts on, so the RUN decides — and when the run does
 * not decide it, the answer is `null` rather than a plausible guess. Nothing
 * outside the run's own lists can stand in: Renovate files warnings under the
 * topic "Configuration Error" too, so the topic carries no severity.
 */
function severityOf(
  run: HeldRun | null,
  message: string,
  topic: string | undefined,
): MessageSeverity | null {
  if (!run) {
    return null;
  }
  const inErrors = run.result.errors.some((m) => sameMessage(m, message, topic));
  const inWarnings = run.result.warnings.some((m) => sameMessage(m, message, topic));
  if (inErrors !== inWarnings) {
    return inErrors ? "error" : "warning";
  }
  if (inErrors && inWarnings) {
    // The same text in both lists — the run does not disambiguate it.
    return null;
  }
  // A topic that did not match is the likelier miss than the text: a caller
  // who reasoned the topic out from the severity gets no hit at all. Retry on
  // the text alone; the recursion cannot loop, the second call passes none.
  return topic === undefined ? null : severityOf(run, message, undefined);
}

/** One of a held run's own messages, addressed by position — so its severity
 *  and its topic are the run's by construction and no text has to match. */
function pickMessage(
  run: HeldRun | null,
  list: "errors" | "warnings",
  param: string,
  index: number,
): ValidationMessage {
  if (!run) {
    throw new Error(`${param} indexes into a run's ${list} — pass the runId those came from.`);
  }
  const held = run.result[list];
  const found = held[index];
  if (!found) {
    throw new Error(
      `${run.runId} has ${held.length} ${list}; there is no ${list}[${index}]. ` +
        "run_config lists them, each with the `index` this parameter takes.",
    );
  }
  return found;
}

export interface McpServerOptions {
  /** Overrides the run store, for tests. */
  store?: RunStore;
}

export function createMcpServer(io: CliIo, options?: McpServerOptions): McpServer {
  // First, and before any argument is validated: the published bundle loses
  // zod's locale to tree-shaking, and without it every rejection reads
  // `Invalid input`. Global config is read when an issue is finalized, so
  // calling it here — after the module-level schema constants — is correct.
  installZodLocale();
  const store = options?.store ?? new RunStore();
  const server = new McpServer(
    {
      name: "renovate-config-debugger",
      // The SERVER's version — the Renovate it speaks for is in the title and
      // in every answer that quotes a version.
      version: pkg.version,
      title: `Renovate Config Debugger (Renovate ${renovateVersion})`,
    },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "run_config",
    {
      title: "Run a Renovate config",
      description:
        "Resolves a Renovate config exactly as the web app does — parse, migrate, massage, " +
        "validate, resolve presets, merge — and HOLDS the trace. Returns a small summary plus a " +
        "runId; every other tool takes that runId, so a whole debugging session describes ONE " +
        "run instead of re-resolving (and re-fetching remote presets) per question. Start here. " +
        "Only the few most recently used runs stay held (`held` in the answer states the limit " +
        "and what is next to be evicted) — an evicted runId is recoverable by re-running the " +
        "same content.",
      // The one tool that reaches the network: `extends` can name a preset on
      // GitHub, GitLab, Gitea or Forgejo. Not idempotent for the same reason —
      // a remote preset can change between two runs, which is exactly why the
      // other tools query a held run.
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      inputSchema: z.strictObject({
        fileName: z
          .string()
          .default("renovate.json")
          .describe("Drives format detection — renovate.json, renovate.json5, .renovaterc, …"),
        content: z
          .string()
          .describe(
            "The config file's contents, as a JSON *string* — the file's text, not the parsed " +
              "object. Pass it exactly as written, comments and all; parsing it is this tool's job.",
          ),
        globalConfig: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Self-hosted global config layer."),
        inheritedConfig: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Inherited config layer."),
        platform: z
          .string()
          .optional()
          .describe("Platform context for `local>` presets. Defaults to github."),
        endpoint: z
          .string()
          .optional()
          .describe(
            "API endpoint for that platform. Setting it WITHHOLDS this server's host tokens " +
              "unless you also set trustEndpoints — you are choosing where credentials would be " +
              "sent, and the config under inspection is allowed to suggest an endpoint.",
          ),
        platformOverride: z
          .boolean()
          .optional()
          .describe(
            "Let platform/endpoint here win over the global config's own values. It never " +
              "unlocks an `endpoint` you set here — only `trustEndpoints` does that — but " +
              "against a global config that sets just a `platform` it does release this " +
              "server's host tokens, since requests then go to that platform's public default.",
          ),
        trustEndpoints: z
          .boolean()
          .optional()
          .describe(
            "Send host tokens even when the global config — or this call's own `endpoint` — " +
              "chooses where preset requests go. Off by default: neither a config you did not " +
              "write nor a value you read out of one may decide where your credentials go.",
          ),
        targetVersion: z
          .string()
          .optional()
          .describe(
            'The user\'s own Renovate version, e.g. "44.186.3". `versionGaps` then lists the ' +
              "options, option values, presets, managers, datasources and versionings in this " +
              "config that do not exist in it. Names only: behaviour is not compared.",
          ),
      }),
    },
    answer(async (args, ctx) => {
      const target =
        args.targetVersion === undefined ? undefined : parseTargetVersion(args.targetVersion);
      const { auth, notes } = resolveRunAuth(
        io.env,
        args.globalConfig,
        {
          trustEndpoints: args.trustEndpoints ?? false,
          platformOverride: args.platformOverride ?? false,
          // The endpoint arrived as a tool PARAMETER: over MCP that is the
          // model's choice, not the user's, and the model may have read it out
          // of the config it is inspecting. Same guard, one layer earlier.
          // `ownEndpoint` is the same value for the global-config branch, which
          // asks whether `platformOverride` can move the destination at all —
          // here the guard above already suppressed, so it never releases.
          ...(args.endpoint ? { callerEndpoint: args.endpoint, ownEndpoint: args.endpoint } : {}),
        },
        "mcp",
      );
      const input = buildPipelineInput({
        fileName: args.fileName,
        content: args.content,
        // Per-run credentials, installed by the pipeline inside its own
        // serialized queue: handlers run concurrently here, so module-level
        // auth would let a trusting run's tokens leak into a run whose
        // untrusted global config picked the endpoint.
        presetAuth: auth,
        globalConfig: args.globalConfig,
        inheritedConfig: args.inheritedConfig,
        platform: args.platform,
        endpoint: args.endpoint,
        platformOverride: args.platformOverride,
      });
      throwIfCancelled(ctx);
      const result: TraceResult = await runPipeline(input, ctx.mcpReq.signal);
      const allNotes = [
        ...notes,
        ...postUpgradeNotes(result.finalConfig, args.globalConfig),
        ...datasourceNameNotes(result, input),
      ];
      return {
        ...runSummary(store.put(result, input), allNotes, store),
        ...(target ? { versionGaps: await askVersionGaps(result, input, target) } : {}),
      };
    }),
  );

  server.registerTool(
    "get_final_config",
    {
      title: "Effective config",
      description:
        "The effective config the run produced — everything merged, Renovate's defaults " +
        "included. Large: pass `keys` for the options you care about. If the question is 'who " +
        "set this option', get_provenance answers it better; if it is 'what would I write " +
        "instead of these presets', use get_resolved_config. This is the RUN's whole config, so " +
        'it reports `configScope: "full"` by default — the globalOnly options are the answer ' +
        "when you are debugging a self-hosted global or inherited layer.",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({ runId: RUN_ID, keys: CONFIG_KEYS, configScope: CONFIG_SCOPE }),
    },
    answer(({ runId, keys, configScope }) => {
      const scope: ConfigScope = configScope ?? "full";
      const projected = projectConfig(finalConfigOf(store.get(runId)), {
        scope,
        ...(keys ? { keys } : {}),
      });
      const view = { finalConfig: projected.config, configView: projected.view };
      if (fitsBudget(view)) {
        return view;
      }
      // Roadmap 073. A `config:recommended` effective config is ~200 kB, so the
      // generic elider used to cut `packageRules` in place and hand back a
      // document that is neither the config nor a description of it. An INDEX
      // is an answer: every top-level option, the bytes its value costs, and
      // the two parameters that turn a name into its value.
      const index = configKeyIndex(projected.config);
      return {
        configIndex: index,
        keys: index.length,
        configView: projected.view,
        note:
          `this run's effective config is ${index.reduce((sum, entry) => sum + entry.bytes, 0)} ` +
          "bytes at this scope — too large to return whole, so this is its key INDEX (each " +
          "option with the bytes its value costs), not the document. Ask again with " +
          '`keys: ["a", "b"]` for the options you care about — `configScope: "package-rules"` ' +
          "additionally drops the ~110 globalOnly options no packageRule can read — or " +
          "get_provenance with one `key` for who set it.",
      };
    }, HINTS.finalConfig),
  );

  server.registerTool(
    "get_preset_tree",
    {
      title: "Preset expansion",
      description:
        "What `extends` expanded into: structure plus per-node contribution stats, NO config " +
        "bodies. A `config:recommended` expansion is over a thousand nodes, so this is depth-" +
        `limited (default ${DEFAULT_TREE_DEPTH}); pass a query to search the whole tree by name ` +
        "instead. Use get_preset_node for one node's body.",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        runId: RUN_ID,
        depth: z
          .number()
          .int()
          .min(0)
          .max(6)
          .optional()
          .describe(
            `Levels to include (default ${DEFAULT_TREE_DEPTH}, max 6). The cap is a size one: ` +
              "a fully expanded `config:recommended` tree is hundreds of kilobytes of JSON. " +
              "To reach deeper, query one node with get_preset_node or search with `query`.",
          ),
        query: z
          .string()
          .optional()
          .describe("Return a flat list of matching preset names instead of the tree."),
      }),
    },
    answer(({ runId, depth, query }) => {
      const { root, stats } = treeStatsOf(store.get(runId).result);
      return query
        ? { summary: stats.summary, matches: searchNodes(stats, query) }
        : { summary: stats.summary, root: viewOf(root, stats, depth ?? DEFAULT_TREE_DEPTH) };
    }, HINTS.tree),
  );

  server.registerTool(
    "get_preset_node",
    {
      title: "One preset's contribution",
      description:
        "One node of the expansion, by preset name or by the structural identity get_preset_tree " +
        "reports. PRESET-NODE BODIES ARE LARGE — query one node at a time, and only ask for a " +
        `body when the stats are not enough. Bodies: ${BODIES.join(", ")} (fetched = as served, ` +
        "input = migrated/massaged, resolved = with its own sub-presets merged in).",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        runId: RUN_ID,
        node: z.string().describe("Preset name, or a `a>b>c` structural identity."),
        body: z.enum(BODIES).optional().describe("Omit for structure and stats only."),
      }),
    },
    answer(({ runId, node, body }) => {
      const { stats } = treeStatsOf(store.get(runId).result);
      const found = findNode(stats, node);
      const kind = parseBody(body);
      const foundDepth = stats.statsById.get(found.id)?.depth ?? 0;
      return {
        node: viewOf(found, stats, foundDepth + 1),
        occurrences: stats.occurrencesByName.get(found.name)?.length ?? 1,
        ...(kind ? bodyOf(found, kind) : {}),
      };
    }, HINTS.node),
  );

  server.registerTool(
    "get_provenance",
    {
      title: "Who set this option",
      description:
        "Per-key provenance: which layer (defaults / global / inherited / each preset / the repo " +
        "config) set each option, and who overrode whom. Without a key: a compact INDEX — every " +
        "option some layer beyond the defaults set, with its winning layer and a short value " +
        "preview. With a key: the full override chain, every layer's before/after. " +
        '`key: "packageRules"` answers differently, because Renovate CONCATENATES that key: you ' +
        "get one contiguous merged-index RANGE per contributing layer plus a one-line digest of " +
        "each rule, never the bodies — `rule: <index>` returns one body, `source` scopes the " +
        "ranges to `repo` or `presets`. This is the tool for 'why is this value what it is': " +
        "read the index, then ask for the one key.",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        runId: RUN_ID,
        key: z
          .string()
          .optional()
          .describe("A top-level config option, e.g. `labels`. Omit for the index."),
        rule: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            'One merged rule by index: its body, its layer and its index inside that layer. `key: "packageRules"` only.',
          ),
        source: RULE_SOURCE,
      }),
    },
    answer(({ runId, key, rule, source }) => {
      const answered = askProvenance(store.get(runId).result, {
        key,
        rule,
        source,
        transport: "mcp",
      });
      if (answered.kind === "index") {
        return {
          note: "index only — pass `key` for that option's full override chain.",
          keys: answered.shown.map(indexView),
        };
      }
      if (answered.kind === "rule") {
        return answered.view;
      }
      if (answered.kind === "rules") {
        // The richest digest that survives the budget WHOLE. Degrading here is
        // semantic (shorter lines, complete ranges); leaving it to the generic
        // elider is structural (2 rules of 727), which is no answer at all.
        const [richest, ...leaner] = RULE_DIGEST_PLANS;
        let view = answered.view(richest);
        for (const plan of leaner) {
          if (fitsBudget(view)) {
            break;
          }
          view = answered.view(plan);
        }
        return view;
      }
      const view = {
        ...entryView(answered.entry),
        ...(answered.perDependency ? { note: answered.perDependency } : {}),
      };
      // Last resort before the generic elider gets it: an override chain
      // whose FINAL value alone blows the budget keeps the chain — which is
      // this tool's answer — and previews the value.
      return fitsBudget(view)
        ? view
        : {
            ...view,
            finalValue: preview(answered.entry.finalValue, 200, { withLength: true }),
            finalValueNote:
              "`finalValue` is a preview — the whole value did not fit this answer's budget. " +
              `get_final_config with \`keys: ["${answered.entry.key}"]\` returns it in full.`,
          };
    }, HINTS.provenance),
  );

  server.registerTool(
    "get_resolved_config",
    {
      title: "Config without external references",
      description:
        "The equivalent config with hosted presets inlined — what you would write instead of the " +
        "`extends` entries. `keep-internal` (default) keeps Renovate's own `config:*` references; " +
        "`full` expands everything. Defaults may only be included in a fully expanded document " +
        "(in one that still extends presets they would merge after them and override them).",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        runId: RUN_ID,
        mode: z.enum(["keep-internal", "full"]).optional(),
        includeDefaults: z.boolean().optional(),
      }),
    },
    answer(({ runId, mode, includeDefaults }) => {
      const resolvedMode: ResolvedConfigMode = mode ?? "keep-internal";
      const answered = askResolved(store.get(runId).result, {
        mode: resolvedMode,
        includeDefaults: includeDefaults ?? false,
        transport: "mcp",
      });
      return {
        mode: answered.mode,
        includeDefaults: answered.includeDefaults,
        ...answered.output,
      };
    }, HINTS.resolved),
  );

  server.registerTool(
    "simulate",
    {
      title: "Would this update match the rules?",
      description:
        "Evaluates every packageRule of the run's effective config against one hypothetical " +
        "dependency update: a verdict per rule with clause-level evidence (which matcher fired, " +
        "what it read), the options the matching rules set for that dependency " +
        "(`finalDependencyConfig`), the branch it lands in (`branch.branchName`) and " +
        "`verdict.text`, the whole outcome in one sentence. " +
        "`rendered.titles` are the commit message and PR title in Renovate's own words, and " +
        "`rendered.prTable` the PR's update table; `{newVersion}` and the like stand for what only " +
        "a lookup knows (`rendered.missing`), and `notRendered` says why there is no text. " +
        "`replacement` is what the `replacement*` options give this dependency. " +
        "`dep.vulnerability` simulates the security update for a known vulnerability. " +
        "Set `manager` and `datasource`: the manager's config block and Renovate's defaults for " +
        "both are merged before the rules. " +
        "`flattened` is the update-type flattening: `updateType` is this update's type; " +
        "`blocks` are the `major`/`minor`/`patch`/`pin`/`digest`/`lockFileMaintenance`/" +
        "`replacement` blocks the config carried before flattening (Renovate's defaults declare " +
        "all seven, so presence alone means nothing); `authoredBlocks` are the ones a human " +
        "actually wrote; `merged` are the keys the matching block set on the final config; " +
        "`appliedBlock` says whether a block was flattened at all and what it changed — `null` " +
        "means there was no block for this update type, and an empty `changed` means the block " +
        "existed and contributed nothing; `consumedBlocks` are the authored blocks that were " +
        "dropped WITHOUT applying, which is why an option you set may not be in the result. " +
        "`note` states which of those happened. " +
        "A `config:recommended` run has ~700 rules — `verdict` and `source` scope the list " +
        '(`source: "repo"` is "just my own config\'s rules"), and `keys` narrows ' +
        '`finalDependencyConfig` to the options you asked about (at `detail: "verdict"`; ' +
        '`detail: "full"` is unprojected by contract and says so). ' +
        "`ruleSources` is the legend for the rule indexes — one merged-index range per " +
        "contributing layer — and every MATCHED rule carries its own `origin` inline. " +
        'By DEFAULT the answer holds the rules that acted (`verdict: "notable"`), because the ' +
        "whole array is ~340 kB on such a run and the transport would elide it into a window " +
        "chosen by byte arithmetic; `ruleFilter` states `total`/`shown`/`hidden` on every answer, " +
        '`verdict: "all"` returns every row, and `rule: N` returns ONE row by index whatever the ' +
        "facets hide. Rules that failed ONLY because " +
        "your `dep` left a field they read unset are summarized in `missingInputs`, and rules a " +
        "matcher THREW on in `evaluationErrors` — both whatever `verdict` you asked for, because " +
        'they report a plain `no-match` and would otherwise read as "nothing matched". An ' +
        "`evaluationErrors.rules` above zero means the tool could not evaluate part of the " +
        "config, so the verdict is incomplete rather than negative. The step-by-step merge trace " +
        'is NOT included unless you ask for detail: "full"; it is the bulk of the payload.',
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        runId: RUN_ID,
        dep: DEP,
        verdict: RULE_VERDICT,
        source: RULE_SOURCE,
        rule: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "One merged rule by index: its whole row — every clause, what it merged, its " +
              '`origin` — whatever `verdict`/`source` would hide. This is how you ask "why did ' +
              'rule N not fire", and what `missingInputs.sampleRuleIndexes` and `ruleSources` ' +
              "hand you indexes for. Out of range names the total.",
          ),
        keys: CONFIG_KEYS,
        configScope: CONFIG_SCOPE,
        detail: z
          .enum(SIMULATE_DETAIL)
          .optional()
          .describe(
            '`verdict` (the default) answers "what matched and what does this dependency end up ' +
              'with"; `full` adds `mergeSteps` and `rawFinalConfig` — ~1 MB on a ' +
              "`config:recommended` run, so ask for it only when you are stepping through the " +
              "merge itself. It does not widen the rule list: `verdict` does that.",
          ),
      }),
    },
    answer(async ({ runId, dep, verdict, source, rule, keys, configScope, detail }, ctx) => {
      const run = store.get(runId);
      const sim = await simulateRun(run, dep, ctx);
      // Roadmap 073: `notable`, not the whole array. The unfiltered answer did
      // not fit the transport budget, so it was already incomplete — by byte
      // arithmetic instead of on purpose. Every narrowing here is reversible by
      // name, and `ruleFilter` says which one applied.
      const view = buildRuleView(sim, run.result, {
        verdict: verdict ?? "notable",
        source: source ?? "all",
        ...(rule !== undefined ? { rule } : {}),
        transport: "mcp",
      });
      // `finalDependencyConfig` is by construction "what applyPackageRules
      // produced for ONE dependency", so the globalOnly class is provably
      // inert here and goes by default — the opposite of get_final_config's
      // document, and stated as such in `configView`.
      const payload = simulationPayload(sim, {
        detail: detail ?? "verdict",
        scope: configScope ?? "package-rules",
        transport: "mcp",
        attribution: view.attribution,
        finalConfig: run.result.finalConfig,
        ruleView: view,
        rendered: await askRendered(run.result.finalConfig, [sim], ctx.mcpReq.signal),
        replacement: sim.replacement,
        ...(keys ? { keys } : {}),
      });
      return { dep: toDependency(dep), ...payload };
    }, HINTS.simulate),
  );

  server.registerTool(
    "simulate_group",
    {
      title: "Which groups form from several updates",
      description:
        "The batch-level question `simulate` cannot answer one dependency at a time: given " +
        "SEVERAL pending updates, which groups form, and does each reach its " +
        "`minimumGroupSize`? Every update in `deps` is simulated exactly as `simulate` would, " +
        "then tallied by the branch Renovate would put it in, computed with Renovate's own branch " +
        "name code: one branch is one PR. One `groupName` can give several branches (major " +
        "updates, replacements, lock file maintenance); top-level `verdict` then starts with " +
        "that, and `splits` lists the branches and the reasons. Each group reports its " +
        "`branchName`, members, `size`, the `minimumGroupSize` gate its members carry and `wouldForm` — " +
        "its `verdict` states the claim in one sentence, and `rendered` has the commit message and " +
        "PR title. Updates alone in their branch are in " +
        "`ungrouped`, one PR each, and disabled ones in `notRaised`. Set `newValue` on every " +
        "update: branch names contain the new major version. The tally is over the `deps` YOU supplied — Renovate " +
        "evaluates minimumGroupSize against the repository's real pending updates, so " +
        '`wouldForm: false` means "these updates alone don\'t reach it", never "this group ' +
        'can never form". ' +
        "Mark an update that minimumReleaseAge still holds back with `pending: true`: Renovate " +
        "leaves it out of the branch and of the count, unless every update there is pending. " +
        "Per-update rule evidence is simulate's answer, one dep at a time.",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        runId: RUN_ID,
        deps: z
          .array(DEP)
          .min(2)
          .describe(
            "The pending updates to tally, at least two — for a single update, `simulate` is " +
              "the question.",
          ),
      }),
    },
    answer(async ({ runId, deps }, ctx) => {
      const run = store.get(runId);
      const simulated: GroupUpdate[] = [];
      // Sequential on purpose: the engine serializes its queue anyway, and a
      // cancelled call must stop enqueuing (see throwIfCancelled).
      for (const dep of deps) {
        simulated.push({ dep: toDependency(dep), sim: await simulateRun(run, dep, ctx) });
      }
      const { tally, notes, runtimeNotes } = await askGroup({
        updates: simulated,
        finalConfig: run.result.finalConfig,
        transport: "mcp",
        signal: ctx.mcpReq.signal,
      });
      return { ...tally, notes, ...(runtimeNotes ? { runtimeNotes } : {}) };
    }, HINTS.group),
  );

  server.registerTool(
    "compare_simulations",
    {
      title: "Did my edit change anything?",
      description:
        "The edit oracle. Run the config before your edit and the config after it, then compare " +
        "the two runs against the same dependency. `summary` is the whole verdict in one line " +
        "and `verdict` is it structured: `identical`, `differs`, or `documentation-only` — only " +
        "prose such as `description` moved, which is not a behavioral difference. " +
        "`stoppedMatching`/`startedMatching` are the rules behind the verdict; `configDelta` is " +
        "the key-level delta, behavioral keys first, each entry tagged `kind`. Everything under " +
        "`identity` is bookkeeping about selector TEXT and is NOT a behavior claim — it goes " +
        "true whenever you edit the very array a rule matches on. A delta side flagged " +
        "`aInherited`/`bInherited` is a Renovate default that reached that run's final config " +
        "without any merge step writing it, not a value the config set. Pass runIdB to compare " +
        "two configs, or depB to compare two dependencies against the same config. `keys` " +
        "narrows the delta to the options you care about; `summary`, `verdict` and `netEffect` " +
        "always describe the WHOLE delta, so narrowing the view never moves the verdict. A " +
        "requested key not in the answer is named in `configView.withheld` with why: " +
        "`identical` (both sides carry it and nothing differs), `absent` (neither side's " +
        "per-dependency config carries it — a rule that did not match this dependency " +
        "contributes nothing), or `global-only`. A side " +
        "that could not evaluate a rule for lack of dependency input reports it in its own " +
        "`missingInputs`, and one whose matcher threw in its own `evaluationErrors`: two blind " +
        "sides agree perfectly, and `identical` over them is not an answer about your edit. " +
        "By default `identity` is stated as counts and `matchedInBoth` is omitted — `detail: " +
        '"rules"` restores the arrays.',
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        runId: RUN_ID,
        dep: DEP,
        runIdB: z.string().optional().describe("The B-side run. Defaults to runId."),
        depB: DEP.optional().describe("The B-side dependency. Defaults to dep."),
        keys: CONFIG_KEYS,
        configScope: CONFIG_SCOPE,
        detail: z
          .enum(COMPARE_DETAIL)
          .optional()
          .describe(
            "`verdict` (the default) is the claim plus its evidence: the verdict, `netEffect`, " +
              "the rules that started/stopped mattering, the key delta, and the identity axis as " +
              "COUNTS. `rules` restores `matchedInBoth` and the identity arrays; `full` is the " +
              "comparison exactly as the engine computes it, selector `signature` strings " +
              "included (they are whole selector arrays re-serialized, next to the `label` that " +
              "already names each rule).",
          ),
      }),
    },
    answer(async ({ runId, dep, runIdB, depB, keys, configScope, detail }, ctx) => {
      const a = store.get(runId);
      const b = runIdB ? store.get(runIdB) : a;
      const [simA, simB] = await Promise.all([
        simulateRun(a, dep, ctx),
        simulateRun(b, depB ?? dep, ctx),
      ]);
      // The per-side caveats are computed outside `comparisonPayload`: the
      // pure diff module states what the two runs did, and a side that never
      // got to evaluate a rule is a fact about that side's INPUT, not about
      // the difference.
      const { comparison, notes, runtimeNotes } = askCompare({
        simA,
        simB,
        twoConfigs: Boolean(runIdB),
        twoDeps: Boolean(depB),
        detail: detail ?? "verdict",
        scope: configScope ?? "package-rules",
        transport: "mcp",
        ...(keys ? { keys } : {}),
      });
      return {
        a: {
          runId: a.runId,
          dep: toDependency(dep),
          missingInputs: simA.missingInputs,
          evaluationErrors: simA.evaluationErrors,
        },
        b: {
          runId: b.runId,
          dep: toDependency(depB ?? dep),
          missingInputs: simB.missingInputs,
          evaluationErrors: simB.evaluationErrors,
        },
        ...comparison,
        ...(runtimeNotes ? { runtimeNotes } : {}),
        // ONE notes array (roadmap 073) — five note-shaped field names was four
        // too many for an agent looking for the map.
        ...(notes.length > 0 ? { notes } : {}),
      };
    }, HINTS.compare),
  );

  server.registerTool(
    "check_versions",
    {
      title: "Would Renovate offer these versions?",
      description:
        "For 'a newer release exists but there is no update' and 'the new value is wrong': runs " +
        "Renovate's own version filters and new-value code on versions YOU supply, with the " +
        "options this run gives the dependency. Per candidate: `outcome` (`update`, `superseded` " +
        "by a higher candidate, `no-change`, `downgrade`, `dropped`), `droppedBy` — the FIRST " +
        "filter that dropped it — and `reason`; for the rest also `updateType` and `newValue`, " +
        "plus `newValueError` when the versioning module threw and Renovate would keep " +
        "currentValue. `versioning`, `rangeStrategy` and `options` are the values used; `notes` " +
        "name options that have no effect because they are set per update type. A wrong " +
        "`newValue` here comes from Renovate's versioning module, not from the config. No " +
        "registry is contacted: `notModelled` lists what a real run also checks.",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        runId: RUN_ID,
        dep: DEP.describe(
          "The dependency as extract_deps returns it. `manager`, `datasource` and " +
            "`currentValue` decide the versioning and the rangeStrategy; for a range also set " +
            "`lockedVersion`, or `currentVersion` for the release in use. `newValue` and " +
            "`updateType` are ignored.",
        ),
        candidates: z
          .array(z.string())
          .min(1)
          .describe(
            "Versions exactly as the registry spells them, prefix and suffix included, e.g. " +
              '["v1.2.0", "21.0.2-jre"].',
          ),
      }),
    },
    answer(async ({ runId, dep, candidates }, ctx) => {
      const { finalConfig } = store.get(runId).result;
      const { signal } = ctx.mcpReq;
      const check = await askVersions({ finalConfig, dep, candidates, transport: "mcp", signal });
      return { dep, ...check };
    }, HINTS.versions),
  );

  server.registerTool(
    "explain_message",
    {
      title: "Explain a validation message or a log line",
      description:
        "Translates one of Renovate's validator messages into what it actually means, with a " +
        "docs link and — when the library knows one — a concrete fix. It always says which you " +
        "got: `translationKnown` is false, with a `note` explaining why, when the curated " +
        "library has no entry for the message, so a bare echo is never ambiguous. Address the " +
        "message BY POSITION — this runId plus errorIndex/warningIndex, the `index` run_config " +
        "reported — and the fix is computed against that exact config snapshot, including the " +
        "edited file text, with the run's own severity and topic. Quoting the text instead " +
        "works, but `severity` is then only as good as the quote: it is the list the run itself " +
        "put the message in, and `null` with a `severityNote` when the run holds no message " +
        "with this text at all. Also takes a line from Renovate's runtime log (pass it as " +
        "`message`, no runId or topic): a known one comes back with topic `Runtime log`, its " +
        "meaning, `configCanFix` and a `workaround`; topic `null` means it was not recognized.",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        message: z
          .string()
          .optional()
          .describe(
            "The message text, VERBATIM as run_config returned it, or a runtime log line. Prefer errorIndex/" +
              "warningIndex when you have a runId — a quote that differs by a character cannot " +
              "be matched to the run.",
          ),
        topic: z
          .string()
          .optional()
          .describe(
            "The message's topic, e.g. `Configuration Error`. Only meaningful with `message`.",
          ),
        runId: z.string().optional().describe("The run the message came from."),
        errorIndex: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "Position in this runId's `errors` — the `index` run_config reported. Needs runId.",
          ),
        warningIndex: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Position in this runId's `warnings`. Needs runId."),
      }),
    },
    answer(({ message, topic, runId, errorIndex, warningIndex }) => {
      const run = runId ? store.get(runId) : null;
      const config = run ? validatedConfigOf(run.result) : null;
      const text = run?.input.content ?? null;
      const selectors = [message, errorIndex, warningIndex].filter((v) => v !== undefined).length;
      if (selectors !== 1) {
        throw new Error(
          "name the message exactly once: `message` with its verbatim text, or `errorIndex` / " +
            "`warningIndex` from run_config's lists for this runId.",
        );
      }
      if (topic !== undefined && (errorIndex !== undefined || warningIndex !== undefined)) {
        throw new Error(
          "`topic` describes a `message`; an indexed message carries the run's own topic.",
        );
      }
      // The cross-link needs the run the message came from — a re-typed
      // message with no runId is exactly the case that cannot have one.
      const linkOf = (picked: ValidationMessage) => (run ? ruleLinkOf(run, picked) : undefined);
      if (errorIndex !== undefined) {
        const picked = pickMessage(run, "errors", "errorIndex", errorIndex);
        return describeMessage(picked, "error", config, text, linkOf(picked));
      }
      if (warningIndex !== undefined) {
        const picked = pickMessage(run, "warnings", "warningIndex", warningIndex);
        return describeMessage(picked, "warning", config, text, linkOf(picked));
      }
      if (message === undefined) {
        // Unreachable after the count check; keeps `message` narrowed to string.
        throw new Error("`message` is required when no index selects one.");
      }
      const held = [...(run?.result.errors ?? []), ...(run?.result.warnings ?? [])].find((m) =>
        sameMessage(m, message),
      );
      const knownTopic = topic ?? held?.topic;
      if (knownTopic === undefined) {
        return describeQuote(message, config, text);
      }
      const quoted: ValidationMessage = { topic: knownTopic, message };
      return describeMessage(quoted, severityOf(run, message, topic), config, text, linkOf(quoted));
    }),
  );

  server.registerTool(
    "get_option_docs",
    {
      title: "What does this option mean?",
      description:
        "What an option does, for the exact pinned Renovate version " +
        `(${renovateVersion}): \`documentation\` is the text of Renovate's official docs (a long ` +
        "one is cut unless `full: true`), then the option table — type, default, allowed " +
        "values, deprecation, and `placement`, which states where the " +
        'option may appear INCLUDING "anywhere": `kind: "unrestricted"` means Renovate\'s ' +
        "validator enforces no nesting for it, so it is legal at the top level and inside any " +
        "container object. Also: whether values are matched as globs/regexes (`patternMatch`; " +
        "`patternRule` overrides the usual rule), `runtimeNotes` on behavior the description " +
        "omits, " +
        "whether they support templating (`supportsTemplating`), whether presets merge or " +
        "replace (`mergeable`), the config `stage` after which Renovate drops the option, and " +
        "for a container the `childOptions` restricted to it (any unrestricted option may " +
        "appear there too). Use this instead of recalling option semantics: they change between " +
        "Renovate releases. Renovate ships no per-option version history, so this cannot say " +
        "when an option was added or changed — only what it means in the pinned version; " +
        "run_config's targetVersion says what another version lacks.",
      // No held run involved — the answer depends only on the pinned Renovate.
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        name: z.string().describe("An option name, or a substring with search: true."),
        search: z
          .boolean()
          .optional()
          .describe(
            "List the options that contain `name` (any text, e.g. `merge queue`) in their name, " +
              "then those with it in their description or documentation — `matchedIn` says which.",
          ),
        full: z.boolean().optional().describe("Return the whole documentation text, uncut."),
      }),
    },
    answer(async ({ name, search, full }) => {
      const answered = await askOptionDocs({ name, search, full, transport: "mcp" });
      if (answered.kind === "search") {
        const { matches, notes } = answered;
        return {
          renovateVersion,
          optionsSourceUrl,
          matches,
          ...(notes.length > 0 ? { notes } : {}),
        };
      }
      // `isContainer` rides on the doc (roadmap 072) — no call site derives it.
      const { doc } = answered;
      return {
        renovateVersion,
        optionsSourceUrl,
        ...doc,
        placement: collapseManagers(doc.placement),
      };
    }, HINTS.optionDocs),
  );

  server.registerTool(
    "get_datasource_facts",
    {
      title: "What can this datasource deliver?",
      description:
        `Facts about one Renovate datasource, read from the pinned version's code (${renovateVersion}): ` +
        "whether releases carry timestamps (`minimumReleaseAge` needs them), whether OSV or " +
        "GitHub vulnerability alerts can cover it (`osvEcosystem`, `githubAlertEcosystem`; null " +
        "means no), whether it returns a `sourceUrl`, its default registries and " +
        "`registryStrategy`, whether `registryUrls` works (`customRegistryUrls`), its default " +
        "versioning, and `digests`. `depends` comes with a note that says on what. It states " +
        "what the code supports, not what a given registry really returns. An unknown name is " +
        "an error that lists the closest or all names.",
      annotations: HELD_RUN_ANNOTATIONS,
      inputSchema: z.strictObject({
        datasource: z.string().describe("For example `docker`, `java-version` or `custom.mine`."),
      }),
    },
    answer(async ({ datasource }) => ({
      renovateVersion,
      ...(await askDatasourceFacts(datasource)),
    })),
  );

  server.registerTool(
    "extract_deps",
    {
      title: "What would Renovate extract from this file?",
      description:
        "Which dependencies Renovate would extract from ONE file: pass its name and contents, get " +
        "the real depName/currentValue/datasource/depType rows from Renovate's own extractors. " +
        "Without a runId, Renovate's DEFAULT file patterns pick the managers, and every one that " +
        "matches and can run here gets a section in `results`. With a `runId`, that run's config " +
        "decides, as in Renovate: enabledManagers, managerFilePatterns, ignorePaths, includePaths " +
        "and customManagers, one section per claiming block. Use it to prove an edit to any of " +
        "those: `fileSelection` says which path entries matched, `claims` which managers claim " +
        "the file by which pattern and why one does not run. `customManager` tries ONE block you " +
        "are still writing, before it is in a config; its section's `explanation` says what each " +
        "matchString did. " +
        "Renovate can keep fewer rows than you see: a section with `supersededBy` is one whose " +
        "rows it drops, so do not write a rule for that manager; a lock file in `files` settles it " +
        "for pep621 against poetry and npm against bun or deno. Read each section's `notes`. " +
        "npm also reads pnpm-workspace.yaml (depType `pnpm.catalog.<name>`, or " +
        "`pnpm-workspace.overrides` with the literal key as depName) and .yarnrc.yml " +
        "(`yarn.catalog.<name>`); `unreadKeys` are top-level keys it ignores. `registryUrls` on " +
        "the file are the registries it sets; a row that gets them from there has " +
        '`registryUrlsFrom: "file"`. Credentials are removed from every URL. `manager` forces ' +
        "one: the only door for a pattern-less manager (argocd, kubernetes, tekton, pep723, …) " +
        "without a config. gradle, maven and flux read many files together: pass the others in " +
        "`files`; rows whose version is in one of those are in the section's `otherFiles`. Some " +
        "managers (terraform, bun, deno, …) cannot run here and answer " +
        "`unsupported-manager`, with notes on how to get the real names. To ask what a run's " +
        "rules do with a row, pass the row's `dep` object to `simulate` (or several to " +
        "`simulate_group`), not the row itself: they reject the row's other fields. Extraction " +
        "only: neither the version lookup nor the write-back to the file is shown.",
      // No network: the answer depends on the arguments and, if named, the held run.
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        fileName: z
          .string()
          .describe(
            "The file's path from the repository root — it drives manager matching " +
              "(package.json, pyproject.toml, Dockerfile, .github/workflows/ci.yaml, …).",
          ),
        content: z.string().describe("The file's contents, verbatim."),
        files: z
          .array(z.strictObject({ fileName: z.string(), content: z.string() }))
          .optional()
          .describe(
            "Other files of the repository that a manager may read, each with its path from the " +
              "repository root: a lock file, .npmrc, .cargo/config.toml, NuGet.config, or for " +
              "gradle, maven and flux the version catalog, gradle.properties, parent pom.xml or " +
              "HelmRepository that the file depends on.",
          ),
        manager: z
          .string()
          .optional()
          .describe(
            "Force this manager instead of running every filename match — the only door for a " +
              "pattern-less manager, and how to pick one of several claimants. With a runId, " +
              "`regex` or `jsonata` keeps only the config's blocks of that type.",
          ),
        runId: RUN_ID.optional().describe(
          "A runId returned by run_config: run that config's managers instead of the defaults.",
        ),
        customManager: z
          .record(z.string(), z.unknown())
          .optional()
          .describe(
            "One `customManagers` block, as you would write it in the config (customType, " +
              "managerFilePatterns, matchStrings, …). Only this block runs. With a runId, that " +
              "config's ignorePaths, enabledManagers and registryAliases apply. Not with `manager`.",
          ),
      }),
    },
    answer(async ({ fileName, content, files, manager, runId, customManager }, ctx) => {
      const held = runId === undefined ? undefined : store.get(runId);
      const report = await askExtraction({
        fileName,
        content,
        files,
        manager,
        customManager,
        run: held && { finalConfig: finalConfigOf(held), refused: wouldRefuse(held.result) },
        signal: ctx.mcpReq.signal,
      });
      return { renovateVersion, ...report };
    }, HINTS.extract),
  );

  let source: Promise<Map<string, string>> | undefined;
  server.registerTool(
    "search_renovate_source",
    {
      title: "Search Renovate's source",
      description:
        "Last resort, for runtime behaviour that no other tool answers: searches the compiled " +
        "JavaScript of the pinned Renovate line by line. First try get_option_docs (options), " +
        "get_datasource_facts (datasources), check_versions (versions that are dropped) and " +
        "explain_message (log lines). Set `context` on the first call to read the code around a " +
        "match. Cite version and file, since the user's version may differ. The first call " +
        "downloads the package from the user's package registry and caches it.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: z.strictObject({
        pattern: z
          .string()
          .min(1)
          .max(500)
          .describe("A JavaScript regular expression, tested against each line."),
        path: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Only these files: a part of the path (`modules/platform/gitlab`) or a glob with `*`, " +
              "`**` and `?` (`dist/workers/**/*.js`). `lib/….ts` paths of the repository work too.",
          ),
        ignoreCase: z.boolean().optional(),
        context: z
          .number()
          .int()
          .min(0)
          .max(MAX_CONTEXT)
          .optional()
          .describe("Lines to add before and after each match (default 0)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .optional()
          .describe(`Matches to return (default ${DEFAULT_LIMIT}); \`matchingLines\` counts all.`),
      }),
    },
    answer(async (question) => {
      const ref = await loadPackageRef();
      if (!ref.ok) {
        throw new Error(ref.problem);
      }
      source ??= loadRenovateSource(ref.data, io.env);
      try {
        await source;
      } catch (err) {
        // A failed download must not answer for the rest of the session.
        source = undefined;
        throw err;
      }
      return searchSource(await source, renovateVersion, question);
    }, HINTS.source),
  );

  return server;
}
