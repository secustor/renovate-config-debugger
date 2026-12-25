import {
  EXTRACTABLE_MANAGERS,
  type CustomManagerInput,
  type ExtractFile,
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
import { custom as customManagers } from "@renovate-config-debugger/engine/data/managers";
import { lock as lockFiles } from "@renovate-config-debugger/engine/data/repository-files";
import { isPlainObject, isTruthy } from "@renovate-config-debugger/engine/is";
import { jsonText } from "@renovate-config-debugger/engine/json";
import { NODE_MANAGERS } from "@renovate-config-debugger/engine/node-managers";
import { CliError } from "../io";
import {
  customSectionNotes,
  EXTRACTION_LIMITS,
  type ExtractSection,
  noRegistryNote,
  notRunMessage,
  notRunNote,
  offByDefaultNote,
  NPM_LOCK_NOTE,
  packageJsonTakeoverNote,
  repositoryNote,
  sectionOf,
  supersededNote,
  supersedingNote,
  unrunnableNotes,
  unusedFilesNote,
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
  /** Other files of the repository, for the managers that read more than one. */
  files?: readonly ExtractFile[] | undefined;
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

/** `manager` and the managers whose result decides whether its rows survive. */
function withRivals(manager: string, candidates: readonly string[]): string[] {
  const rivals = [...supersedersOf(manager), ...(SUPERSEDES_MANAGERS[manager] ?? [])];
  return [manager, ...rivals.filter((name) => candidates.includes(name))];
}

function lockFilesOf(section: ExtractSection | undefined): string[] {
  if (section === undefined) {
    return [];
  }
  return (section.ok ? section.file.lockFiles : section.lockFiles) ?? [];
}

/** Upstream's supersedes step: the superseding manager wins, unless the other one
 *  has a lock file for this package file. */
function markSuperseded(sections: readonly ExtractSection[]): ExtractSection[] {
  const sectionFor = (name: string) => sections.find((section) => section.manager === name);
  return sections.map((section) => {
    const { manager } = section;
    if (!section.ok || manager === undefined) {
      return section;
    }
    for (const over of SUPERSEDES_MANAGERS[manager] ?? []) {
      const other = sectionFor(over);
      const locks = lockFilesOf(other);
      if (locks.length > 0) {
        const note = supersededNote(manager, over, locks);
        return withNotes({ ...section, supersededBy: over }, [note]);
      }
      if (other?.ok) {
        return withNotes(section, [supersedingNote(manager, over)]);
      }
    }
    const by = supersedersOf(manager).find((name) => sectionFor(name)?.ok);
    if (by === undefined) {
      return section;
    }
    const locks = lockFilesOf(section);
    return locks.length > 0
      ? withNotes(section, [supersedingNote(manager, by, locks)])
      : withNotes({ ...section, supersededBy: by }, [supersededNote(manager, by)]);
  });
}

/** Bun and deno take the package.json next to their lock file, unless npm has a lock file there. */
const TAKEOVER_LOCKS: Readonly<Record<string, readonly string[]>> = {
  bun: lockFiles.bun,
  deno: lockFiles.deno,
};

/** The first of `names` that was supplied for the asked file's directory. */
function suppliedSibling(
  { fileName, files = [] }: ExtractionQuestion,
  names: readonly string[],
): string | undefined {
  const dir = fileName.slice(0, fileName.lastIndexOf("/") + 1);
  return names.map((name) => dir + name).find((path) => files.some((f) => f.fileName === path));
}

/** bun and deno, unless the config keeps them from running. */
function markTakeover({ question, config }: Scope, section: ExtractSection): ExtractSection {
  if (question.fileName.split("/").at(-1) !== "package.json") {
    return section;
  }
  const takers = Object.keys(TAKEOVER_LOCKS).filter(
    (name) =>
      config === undefined ||
      planManager(question.fileName, config, name).notRunBecause.every(
        (reason) => reason === "no-pattern-match",
      ),
  );
  if (takers.length === 0) {
    return section;
  }
  const npmLock = suppliedSibling(question, lockFiles.npm);
  if (npmLock !== undefined) {
    return withNotes(section, [
      supersedingNote("npm", takers.join(" or "), [npmLock]),
      NPM_LOCK_NOTE,
    ]);
  }
  for (const by of takers) {
    const lock = suppliedSibling(question, TAKEOVER_LOCKS[by] ?? []);
    if (lock !== undefined) {
      const note = supersededNote("npm", by, [lock]);
      return withNotes({ ...section, supersededBy: by }, [note]);
    }
  }
  return withNotes(section, [packageJsonTakeoverNote(takers)]);
}

/** The files a repository-wide manager gets: those its file patterns and the path
 *  options select, or all of them when it is forced on a file they do not. */
function packageFilesFor({ question, config }: Scope, manager: string): string[] {
  const { fileName, files = [] } = question;
  const claims = (path: string) =>
    config === undefined
      ? matchManagersForFile(path).includes(manager)
      : planManager(path, config, manager).notRunBecause.length === 0;
  const paths = [fileName, ...files.map((file) => file.fileName)];
  return claims(fileName) ? paths.filter(claims) : paths;
}

function isRepositoryWide(manager: string): boolean {
  return Object.hasOwn(NODE_MANAGERS.repository, manager);
}

async function runBuiltIn(scope: Scope, manager: string): Promise<ExtractSection> {
  const { question, config } = scope;
  const { fileName, content, files = [], signal } = question;
  const outcome = await extractDeps(
    {
      fileName,
      content,
      supportFiles: [...files],
      manager,
      extraManagers: NODE_MANAGERS,
      ...(isRepositoryWide(manager) ? { packageFiles: packageFilesFor(scope, manager) } : {}),
      ...(config === undefined ? {} : { config: managerExtractConfig(config, manager) }),
    },
    signal,
  );
  if (!outcome.ok) {
    const why = outcome.reason === "unsupported-manager" ? unrunnableNotes(manager) : [];
    return withNotes({ manager, ...sectionOf(outcome) }, [...why, ...repositoryNote(manager)]);
  }
  const section: ExtractSection = { manager, ...sectionOf(outcome) };
  return withNotes(
    manager === "npm" ? markTakeover(scope, section) : section,
    [
      ...(config === undefined ? [offByDefaultNote(manager)] : []),
      noRegistryNote(outcome.file, outcome.supportFilesRead),
      ...repositoryNote(manager),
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
  return (
    EXTRACTABLE_MANAGERS.includes(manager) ||
    Object.hasOwn(NODE_MANAGERS.file, manager) ||
    isRepositoryWide(manager)
  );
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
  const wanted = manager === undefined ? claimants : withRivals(manager, claimants);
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

const CUSTOM_TYPE = new RegExp(`^(?:custom\\.)?(${customManagers.join("|")})$`);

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
    builtIn = custom ? [] : withRivals(manager, runningNames);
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

function repositoryPath(fileName: string): string {
  return fileName.replace(/^(?:\.\/)+/, "");
}

/** The supplied files, one spelling per path; a second text for a path is an error. */
function normalizedFiles({ fileName, files = [] }: ExtractionQuestion): ExtractFile[] {
  const seen = new Set([repositoryPath(fileName)]);
  return files.map((file) => {
    const path = repositoryPath(file.fileName);
    if (seen.has(path)) {
      throw new CliError(`${path} is passed twice; pass each file once`);
    }
    seen.add(path);
    return { ...file, fileName: path };
  });
}

/** The supplied files without any effect: a wrong path would otherwise go unnoticed. */
function unusedFiles(question: ExtractionQuestion, sections: readonly ExtractSection[]): string[] {
  const used = new Set(sections.flatMap((section) => section.supportFilesRead ?? []));
  const lock = suppliedSibling(question, Object.values(TAKEOVER_LOCKS).flat());
  if (lock !== undefined && sections.some((section) => section.manager === "npm")) {
    used.add(lock);
  }
  return (question.files ?? []).map(({ fileName }) => fileName).filter((path) => !used.has(path));
}

export async function askExtraction(asked: ExtractionQuestion): Promise<ExtractReport> {
  const files = normalizedFiles(asked);
  const question = { ...asked, fileName: repositoryPath(asked.fileName), files };
  const report = await answer(question);
  const unused = unusedFiles(question, report.results);
  return unused.length === 0
    ? report
    : { ...report, notes: [...report.notes, unusedFilesNote(unused)] };
}

async function answer(question: ExtractionQuestion): Promise<ExtractReport> {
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
  return report.results.some((outcome) => outcome.ok || outcome.otherFiles !== undefined);
}
