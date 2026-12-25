import {
  EXTRACTABLE_MANAGERS,
  type CustomManagerInput,
  extractCustomDeps,
  extractDeps,
  type ExtractionPlan,
  type FileSelection,
  type ManagerClaim,
  managerExtractConfig,
  matchManagersForFile,
  planExtraction,
  planManager,
  runPipeline,
  SUPERSEDES_MANAGERS,
} from "@renovate-config-debugger/engine";
import { isPlainObject, isTruthy } from "@renovate-config-debugger/engine/is";
import { jsonText } from "@renovate-config-debugger/engine/json";
import { CliError } from "../io";
import {
  customSectionNotes,
  EXTRACTION_LIMITS,
  type ExtractSection,
  noRegistryNote,
  notRunMessage,
  notRunNote,
  offByDefaultNote,
  packageJsonTakeoverNote,
  sectionOf,
  supersededNote,
  supersedingNote,
  unrunnableNotes,
} from "../projections/extract";
import { wouldRefuse } from "../run-input";

/**
 * "What would Renovate extract from this file?" — behind `rcd extract` and the
 * MCP server's `extract_deps` (see `./pipeline` for what this layer is).
 *
 * Without a run, Renovate's default file patterns pick the managers and every
 * match that can run here does. That is more than Renovate keeps, so a section
 * whose rows Renovate would drop says so in `supersededBy`. With a run, its
 * config picks them, custom managers and ignorePaths included, and each manager
 * that is left out says why.
 */

/** The resolved config whose managers should run. */
export interface ExtractionRun {
  finalConfig: Record<string, unknown>;
  /** Renovate would refuse the config, and so extract nothing at all. */
  refused: boolean;
}

export interface ExtractionQuestion {
  /** The path as Renovate sees it: relative to the repository root. */
  fileName: string;
  content: string;
  manager?: string | undefined;
  run?: ExtractionRun | undefined;
  /** One `customManagers` block to try, in `run`'s config or in the defaults. */
  customManager?: Record<string, unknown> | undefined;
  /** Stops enqueuing further managers when the caller cancelled (MCP). */
  signal?: AbortSignal | undefined;
}

export interface ExtractReport {
  fileName: string;
  /** Every manager whose file patterns matched, extractable or not. */
  matchedManagers: string[];
  requestedManager?: string;
  /** With a config: whether its ignorePaths and includePaths let the file through. */
  fileSelection?: FileSelection;
  /** With a config: which managers claim the file, and why one does not run. */
  claims?: ManagerClaim[];
  results: ExtractSection[];
  notes: string[];
}

type Config = Record<string, unknown>;

/** What one call works with: the config, if any, and what it says about the file. */
interface Scope {
  question: ExtractionQuestion;
  config?: Config;
  plan?: ExtractionPlan;
}

/** The managers that would drop `manager`'s rows if they extract the same file. */
function supersedersOf(manager: string): string[] {
  return Object.keys(SUPERSEDES_MANAGERS).filter((name) =>
    SUPERSEDES_MANAGERS[name]?.includes(manager),
  );
}

function withNotes(section: ExtractSection, notes: readonly string[]): ExtractSection {
  return notes.length === 0 ? section : { ...section, notes: [...(section.notes ?? []), ...notes] };
}

/** Upstream's supersedes step, for a repository without lock files. */
function markSuperseded(sections: readonly ExtractSection[]): ExtractSection[] {
  const extracted = (name: string) =>
    sections.some((section) => section.ok && section.manager === name);
  return sections.map((section) => {
    const { manager } = section;
    if (!section.ok || manager === undefined) {
      return section;
    }
    const by = supersedersOf(manager).find(extracted);
    if (by !== undefined) {
      return withNotes({ ...section, supersededBy: by }, [supersededNote(manager, by)]);
    }
    const over = SUPERSEDES_MANAGERS[manager]?.find(extracted);
    return over === undefined ? section : withNotes(section, [supersedingNote(manager, over)]);
  });
}

/** bun and deno, unless the config keeps them from running. */
function takeoverNotes({ question, config }: Scope): string[] {
  if (question.fileName.split("/").at(-1) !== "package.json") {
    return [];
  }
  const takers = ["bun", "deno"].filter(
    (name) =>
      config === undefined ||
      planManager(question.fileName, config, name).notRunBecause.every(
        (reason) => reason === "no-pattern-match",
      ),
  );
  return takers.length === 0 ? [] : [packageJsonTakeoverNote(takers)];
}

async function runBuiltIn(scope: Scope, manager: string): Promise<ExtractSection> {
  const { question, config } = scope;
  const { fileName, content, signal } = question;
  const outcome = await extractDeps(
    {
      fileName,
      content,
      manager,
      ...(config === undefined ? {} : { config: managerExtractConfig(config, manager) }),
    },
    signal,
  );
  if (!outcome.ok) {
    const why = outcome.reason === "unsupported-manager" ? unrunnableNotes(manager) : [];
    return withNotes({ manager, ...outcome }, why);
  }
  return withNotes(
    { manager, ...sectionOf(outcome) },
    [
      ...(manager === "npm" ? takeoverNotes(scope) : []),
      ...(config === undefined ? [offByDefaultNote(manager)] : []),
      noRegistryNote(outcome.file),
    ].filter(isTruthy),
  );
}

async function runBlock(
  { fileName, content, signal }: ExtractionQuestion,
  config: Config,
  block: CustomManagerInput,
  customManager: ExtractSection["customManager"],
): Promise<ExtractSection> {
  const type = String(block.customType);
  const outcome = await extractCustomDeps(
    { fileName, content, block: managerExtractConfig(config, type, block), explain: true },
    signal,
  );
  const section = { manager: `custom.${type}`, customManager, ...sectionOf(outcome) };
  return withNotes(section, customSectionNotes(section, block));
}

function blockAt(config: Config, index: number | undefined): CustomManagerInput {
  const blocks: unknown = config.customManagers;
  const block: unknown = Array.isArray(blocks) && index !== undefined ? blocks[index] : undefined;
  return isPlainObject(block) ? block : {};
}

/** Sequential on purpose: the engine serializes its queue anyway, and a
 *  cancelled call must stop enqueuing. */
async function inOrder(
  tasks: readonly (() => Promise<ExtractSection>)[],
): Promise<ExtractSection[]> {
  const sections: ExtractSection[] = [];
  for (const task of tasks) {
    sections.push(await task());
  }
  return sections;
}

function isExtractable(manager: string): boolean {
  return EXTRACTABLE_MANAGERS.includes(manager);
}

/** No config: the default patterns pick the managers. */
async function askDefaults(scope: Scope): Promise<ExtractReport> {
  const { fileName, content, manager, signal } = scope.question;
  const matchedManagers = matchManagersForFile(fileName);
  const claimants = matchedManagers.filter(isExtractable);
  const base = { fileName, matchedManagers, notes: [EXTRACTION_LIMITS] };
  if (manager === undefined && claimants.length === 0) {
    // Nothing matched (`no-manager`) or nothing that did can run
    // (`unsupported-manager`): the engine says which.
    const outcome = await extractDeps({ fileName, content }, signal);
    const section = withNotes(sectionOf(outcome), matchedManagers.flatMap(unrunnableNotes));
    return { ...base, results: [section] };
  }
  // A forced manager's superseders run too: whether its rows survive depends on them.
  const wanted =
    manager === undefined
      ? claimants
      : [manager, ...supersedersOf(manager).filter((name) => claimants.includes(name))];
  const results = markSuperseded(
    await inOrder(wanted.map((name) => () => runBuiltIn(scope, name))),
  );
  return manager === undefined
    ? { ...base, results }
    : {
        ...base,
        requestedManager: manager,
        results: results.filter((section) => section.manager === manager),
      };
}

const CUSTOM_TYPE = /^(?:custom\.)?(regex|jsonata)$/;

/** With a config: exactly the managers Renovate would run, or the forced one. */
async function askRun(scope: Scope, config: Config, plan: ExtractionPlan): Promise<ExtractReport> {
  const { fileName, manager } = scope.question;
  const { fileSelection, claims } = plan;
  const custom = manager === undefined ? null : CUSTOM_TYPE.exec(manager);
  const running = claims.filter((claim) => claim.notRunBecause.length === 0);
  const runningNames = running.map((claim) => claim.manager);
  const blocks = running
    .filter(
      (claim) =>
        claim.customManager !== undefined &&
        (manager === undefined || claim.manager === `custom.${custom?.[1]}`),
    )
    .map(
      ({ customManager }) =>
        () =>
          runBlock(scope.question, config, blockAt(config, customManager), customManager),
    );
  let builtIn = running.filter((c) => c.customManager === undefined).map((c) => c.manager);
  if (manager !== undefined) {
    builtIn = custom
      ? []
      : [manager, ...supersedersOf(manager).filter((name) => runningNames.includes(name))];
  }
  let results = markSuperseded(
    await inOrder([...builtIn.map((name) => () => runBuiltIn(scope, name)), ...blocks]),
  );
  if (manager !== undefined && !custom) {
    const forced = planManager(fileName, config, manager);
    const note = notRunNote(forced);
    results = results
      .filter((section) => section.manager === manager)
      .map((section) => (section.ok && note ? withNotes(section, [note]) : section));
  }
  if (results.length === 0) {
    results = [
      {
        ok: false,
        reason: "not-selected",
        matchedManagers: [],
        message: notRunMessage(fileName, plan, custom ? `custom.${custom[1]}` : undefined),
      },
    ];
  }
  return {
    fileName,
    matchedManagers: [
      ...new Set(claims.filter((c) => c.matchedPatterns.length > 0).map((c) => c.manager)),
    ],
    ...(manager === undefined ? {} : { requestedManager: manager }),
    fileSelection,
    claims,
    results,
    notes: [EXTRACTION_LIMITS],
  };
}

/** Migrates and validates one block the way a config that holds it would be. */
async function resolveBlock(block: Record<string, unknown>, signal: AbortSignal | undefined) {
  const result = await runPipeline(
    { fileName: "renovate.json", content: jsonText({ customManagers: [block] }) },
    signal,
  );
  if (!result.finalConfig) {
    throw new CliError(
      `the customManager block could not be resolved: ${result.errors.map((e) => e.message).join("; ")}`,
    );
  }
  return {
    defaults: result.finalConfig,
    block: blockAt(result.finalConfig, 0),
    refusals: result.errors.map((error) => `Validating the block reports: ${error.message}`),
    refused: wouldRefuse(result),
  };
}

/** One block the caller wrote, before it is in any config. */
async function askInlineBlock(question: ExtractionQuestion): Promise<ExtractReport> {
  const { fileName, run, customManager = {}, signal } = question;
  const { defaults, block, refusals } = await resolveBlock(customManager, signal);
  const config = { ...(run?.finalConfig ?? defaults), customManagers: [block] };
  const { fileSelection, claims } = planExtraction(fileName, config);
  const claim = claims.find((entry) => entry.customManager === 0);
  // A block still without patterns can be tried for its matchStrings alone.
  const noPatterns = block.managerFilePatterns === undefined;
  const because = (claim?.notRunBecause ?? []).filter(
    (reason) => !(noPatterns && reason === "no-pattern-match"),
  );
  const plan = { fileSelection, claims: claim ? [{ ...claim, notRunBecause: because }] : [] };
  const section: ExtractSection =
    because.length === 0 || because[0] === "unknown-customType"
      ? await runBlock(question, config, block, "inline")
      : {
          ok: false,
          reason: "not-selected",
          manager: claim?.manager,
          customManager: "inline",
          matchedManagers: [],
          message: notRunMessage(fileName, plan),
        };
  return {
    fileName,
    matchedManagers: claim && claim.matchedPatterns.length > 0 ? [claim.manager] : [],
    fileSelection,
    claims: plan.claims,
    results: [section],
    notes: [
      ...refusals,
      ...(noPatterns
        ? ["The block has no managerFilePatterns, so Renovate would run it on no file."]
        : []),
      EXTRACTION_LIMITS,
    ],
  };
}

export async function askExtraction(asked: ExtractionQuestion): Promise<ExtractReport> {
  const question = { ...asked, fileName: asked.fileName.replace(/^(?:\.\/)+/, "") };
  const { fileName, manager, customManager, run } = question;
  if (manager !== undefined && customManager !== undefined) {
    throw new CliError("pass either a manager or a customManager block, not both");
  }
  const report = customManager
    ? await askInlineBlock(question)
    : run
      ? await askRun(
          { question, config: run.finalConfig },
          run.finalConfig,
          planExtraction(fileName, run.finalConfig),
        )
      : await askDefaults({ question });
  return run?.refused
    ? {
        ...report,
        notes: [
          "Renovate would refuse this config, so it would extract nothing until that is fixed.",
          ...report.notes,
        ],
      }
    : report;
}

/** Whether at least one section actually produced dependencies. */
export function anySucceeded(report: ExtractReport): boolean {
  return report.results.some((outcome) => outcome.ok);
}
