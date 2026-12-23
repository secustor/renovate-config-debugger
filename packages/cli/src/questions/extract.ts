import {
  EXTRACTABLE_MANAGERS,
  extractDeps,
  matchManagersForFile,
  SUPERSEDES_MANAGERS,
} from "@renovate-config-debugger/engine";
import { isTruthy } from "@renovate-config-debugger/engine/is";
import {
  type ExtractSection,
  noRegistryNote,
  offByDefaultNote,
  packageJsonTakeoverNote,
  supersededNote,
  supersedingNote,
  unrunnableNotes,
} from "../projections/extract";

/**
 * "What would Renovate extract from this file?" — behind `rcd extract` and the
 * MCP server's `extract_deps` (see `./pipeline` for what this layer is).
 *
 * Several managers can claim one filename (`pyproject.toml` is pep621's,
 * pixi's and poetry's): with no `manager`, every EXTRACTABLE match runs and
 * gets its own section. That is more than Renovate keeps, so a section whose
 * rows Renovate would drop says so in `supersededBy`. `manager` forces one —
 * the only door for a pattern-less manager (empty `managerFilePatterns`).
 */

export interface ExtractionQuestion {
  fileName: string;
  content: string;
  manager?: string | undefined;
  /** Stops enqueuing further managers when the caller cancelled (MCP). */
  signal?: AbortSignal | undefined;
}

export interface ExtractReport {
  fileName: string;
  /** Every manager whose file patterns matched, extractable or not. */
  matchedManagers: string[];
  requestedManager?: string;
  results: ExtractSection[];
}

/** The managers that would drop `manager`'s rows if they extract the same file. */
function supersedersOf(manager: string): string[] {
  return Object.keys(SUPERSEDES_MANAGERS).filter((name) =>
    SUPERSEDES_MANAGERS[name]?.includes(manager),
  );
}

function withNote(section: ExtractSection, note: string): ExtractSection {
  return { ...section, notes: [...(section.notes ?? []), note] };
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
      return withNote({ ...section, supersededBy: by }, supersededNote(manager, by));
    }
    const over = SUPERSEDES_MANAGERS[manager]?.find(extracted);
    return over === undefined ? section : withNote(section, supersedingNote(manager, over));
  });
}

function isPackageJson(fileName: string): boolean {
  return fileName.split("/").at(-1) === "package.json";
}

export async function askExtraction(question: ExtractionQuestion): Promise<ExtractReport> {
  const { fileName, content, manager, signal } = question;
  const matchedManagers = matchManagersForFile(fileName);
  const run = async (name: string): Promise<ExtractSection> => {
    const outcome = await extractDeps({ fileName, content, manager: name }, signal);
    if (!outcome.ok) {
      const why = outcome.reason === "unsupported-manager" ? unrunnableNotes(name) : [];
      return { manager: name, ...outcome, ...(why.length > 0 ? { notes: why } : {}) };
    }
    const notes = [
      ...(name === "npm" && isPackageJson(fileName)
        ? [packageJsonTakeoverNote(["bun", "deno"])]
        : []),
      ...[offByDefaultNote(name), noRegistryNote(outcome.file)].filter(isTruthy),
    ];
    return { manager: name, ...outcome, ...(notes.length > 0 ? { notes } : {}) };
  };
  const claimants = matchedManagers.filter((name) => EXTRACTABLE_MANAGERS.includes(name));
  if (manager === undefined && claimants.length === 0) {
    // Nothing matched (`no-manager`) or nothing that did can run
    // (`unsupported-manager`): the engine says which.
    const outcome = await extractDeps({ fileName, content }, signal);
    const notes = matchedManagers.flatMap(unrunnableNotes);
    return {
      fileName,
      matchedManagers,
      results: [{ ...outcome, ...(notes.length > 0 ? { notes } : {}) }],
    };
  }
  // A forced manager's superseders run too: whether its rows survive depends on them.
  const wanted =
    manager === undefined
      ? claimants
      : [manager, ...supersedersOf(manager).filter((name) => claimants.includes(name))];
  const sections: ExtractSection[] = [];
  // Sequential on purpose: the engine serializes its queue anyway, and a
  // cancelled call must stop enqueuing.
  for (const name of wanted) {
    sections.push(await run(name));
  }
  const results = markSuperseded(sections);
  return manager === undefined
    ? { fileName, matchedManagers, results }
    : {
        fileName,
        matchedManagers,
        requestedManager: manager,
        results: results.filter((section) => section.manager === manager),
      };
}

/** Whether at least one section actually produced dependencies. */
export function anySucceeded(report: ExtractReport): boolean {
  return report.results.some((outcome) => outcome.ok);
}
