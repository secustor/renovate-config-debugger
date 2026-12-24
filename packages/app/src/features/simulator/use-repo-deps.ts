/**
 * Roadmap 078 — the From-repository picker's discovery: walk the loaded
 * repository's git tree, keep the paths the EXTRACTABLE managers claim, fetch
 * those files and run Renovate's own extraction over each. Feature-local: this
 * hook computes the view; its contract types (`RepoDep`, `RepoDepFile`,
 * `RepoDepsView`, `LoadedRepo`) live in `src/types/repo.ts` so the shell can
 * hold the result without importing the feature's internals, and
 * `repo-deps.ts` holds the pure `PackageDependency → FormState` mapping.
 *
 * Discovery is ON DEMAND — `ensure()` fires when the reader opens the tab,
 * never on the load itself: a tab nobody opens must not spend the rate limit.
 * One discovery per loaded repo AND per walk config (roadmap 093's custom
 * managers plus the resolved per-manager config: an edit that changes them has
 * to re-walk); a new load or a changed config invalidates the old one by KEY (the stale report simply
 * stops being the displayed view), so nothing here writes state during render —
 * and a superseded discovery's late settlement is dropped by attempt token, so
 * it can never clobber the fresh view.
 *
 * `ensure`'s IDENTITY is keyed to that discovery key, deliberately: the shell's
 * doors fire it from an effect whose only other deps are which tab is open, so
 * a stable callback would leave an already-open tab on the idle fallback
 * forever.
 */
import { ignoredDirectories } from "@renovate-config-debugger/engine/data/options";
import { isCustomManagerLabel } from "@/lib/custom-manager-label";
import { useCallback, useMemo, useRef, useState } from "react";
import { ownValue } from "@renovate-config-debugger/engine/is";
import { jsonText } from "@renovate-config-debugger/engine/json";
import { isTreeListingPlatform } from "@/data/host-tokens";
import { EMPTY_REPO_DEPS, repoDepsOfFile } from "./repo-deps";
import { useLatestRef } from "@/hooks/use-latest-ref";
import { loadEngine } from "@/platform/engine-chunk";
import { loadRepoFile, loadRepoTree } from "@/platform/run";
import { causedErrorMessage, causedStatusCode } from "@renovate-config-debugger/engine/errors";
import type { ExtractableWalkOptions, ExtractOutcome } from "@renovate-config-debugger/engine";
import type { LoadedRepo, RepoDep, RepoDepFile, RepoDepsView } from "@/types/repo";

/** The `customManagers[]` blocks a run resolved, as discovery takes them:
 *  plain objects, validated no further — the engine reads what it needs. */
export type CustomManagerBlocks = readonly Record<string, unknown>[];

/** The run's resolved per-manager `managerFilePatterns`/`enabled` and its
 *  `enabledManagers` — what lets the walk find a pattern-less built-in
 *  manager's files (kubernetes, argocd, …) and honour disabled ones. */
export type ManagerWalkConfig = Pick<
  ExtractableWalkOptions,
  "managers" | "enabledManagers" | "enabled"
>;

/** Every matched file is fetched by default; this is only a runaway backstop
 *  for pathological monorepos (each file is one request, and an anonymous
 *  GitHub session has 60 an hour). The view counts anything it drops. */
const MAX_REPO_DEP_FILES = 500;

/** How many file GETs are in flight at once — a browser allows about this many
 *  per origin anyway, and the walk must not starve the rest of the page. */
const FETCH_CONCURRENCY = 6;

/**
 * `items.map(work)` at a bounded fan-out, results kept in input order. The
 * first rejection stops the pool from issuing anything further and propagates:
 * a host failure here is usually the rate limit, so the requests still queued
 * already know their answer. `discover` below is the only caller; the export
 * exists for the unit test.
 */
export async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  // One shared iterator IS the queue: a worker's next pull is the next index,
  // and its exhaustion is the bound — an `undefined` element is work, not an end.
  const queue = items.entries();
  let stopped = false;
  const worker = async () => {
    while (!stopped) {
      const pulled = queue.next();
      if (pulled.done) {
        return;
      }
      const [index, item] = pulled.value;
      try {
        out[index] = await work(item);
      } catch (err) {
        stopped = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** What became of one matched file — the ledger entry the walk's own record
 *  (`path`, `managers`) is completed with. `error` carries the engine's reason
 *  for an EXTRACTION failure only; a file that was never fetched (`not-read`,
 *  `unreadable`) has none. */
type FileLedger = Pick<RepoDepFile, "outcome" | "depCount" | "error">;

/** A matched file the cap dropped: claimed, never fetched, so nothing at all
 *  is known about what is inside it. */
const NOT_READ: FileLedger = {
  outcome: "not-read",
  depCount: 0,
};

/** Renovate's own default ignorePaths, applied to the walk. */
const IGNORED_PATH = new RegExp(`(^|/)(${ignoredDirectories.join("|")})/`);

export interface RepoDeps {
  view: RepoDepsView;
  /** Kick discovery off if it has not run for the current repo yet. */
  ensure: () => void;
}

function repoKey(repo: LoadedRepo): string {
  return `${repo.platform}:${repo.repo}@${repo.ref ?? ""}:${repo.endpoint ?? ""}`;
}

/** The discovery's identity: the repository AND the custom managers and
 *  manager config the walk was given, so a config edit that changes them
 *  re-discovers while a re-run with the same ones keeps the report on screen. */
function discoveryKey(
  repo: LoadedRepo,
  customManagers: CustomManagerBlocks,
  walkConfig: ManagerWalkConfig,
): string {
  let blocks = `${customManagers.length}`;
  try {
    blocks = jsonText([customManagers, walkConfig]);
  } catch {
    // A config value that cannot be serialized still has to key something.
  }
  return `${repoKey(repo)}|${blocks}`;
}

/** What ONE extraction run over a file produced — a built-in's, or one custom
 *  block's. `rows` is the PINNABLE rows, which can be 0 on a real extraction. */
export type FileRun =
  | { status: "extracted"; rows: number }
  | { status: "no-deps" }
  | { status: "error"; message?: string };

/**
 * The ledger entry for a file several extractors ran over (roadmap 093): a
 * built-in and every custom block that claimed it. Extracted if ANY run
 * extracted, else errored if any failed, and `depCount` totals every run. A
 * failure's reason survives only when nothing extracted beside it — the ledger
 * has one outcome, so a message under an `extracted` entry would describe a row
 * it contradicts.
 */
export function mergeFileRuns(runs: readonly FileRun[]): FileLedger {
  const extracted = runs.filter((run) => run.status === "extracted");
  if (extracted.length === 0) {
    const failed = runs.find((run) => run.status === "error");
    return {
      outcome: failed === undefined ? "no-deps" : "error",
      depCount: 0,
      ...(failed?.message === undefined ? {} : { error: failed.message }),
    };
  }
  return {
    outcome: "extracted",
    depCount: extracted.reduce((total, run) => total + run.rows, 0),
  };
}

/** An extraction that produced nothing, as the ledger records it. Upstream's
 *  `unsupported-manager`/`no-manager` are failures, not emptiness — and their
 *  engine-phrased messages ride the same field as a broken `matchStrings`, the
 *  one failure here whose cause is the reader's own config. */
function failedRun(outcome: Extract<ExtractOutcome, { ok: false }>): FileRun {
  return outcome.reason === "no-deps"
    ? { status: "no-deps" }
    : { status: "error", message: outcome.message };
}

async function discover(
  repo: LoadedRepo,
  customManagers: CustomManagerBlocks,
  walkConfig: ManagerWalkConfig,
  signal: AbortSignal,
): Promise<RepoDepsView> {
  const engine = await loadEngine();
  const opts = { suppressTokens: repo.suppressTokens };
  const request = {
    platform: repo.platform,
    repo: repo.repo,
    ...(repo.endpoint === undefined ? {} : { endpoint: repo.endpoint }),
    ...(repo.ref === undefined ? {} : { ref: repo.ref }),
  };
  const tree = await loadRepoTree({ ...request, signal }, opts);
  // The ref the walk resolved, so no file read repeats the default-branch lookup.
  const fileRequest = {
    ...request,
    signal,
    ...(tree.ref === undefined ? {} : { ref: tree.ref }),
  };
  // One bulk pass over the tree (per-manager, inside the engine) — a
  // per-path scan would rebuild the manager table and its per-pattern debug
  // strings tens of thousands of times on a large tree. It hands back the
  // ATTRIBUTION (which managers claim each path), which is what the Extract
  // phase's first node reports on.
  const walk = engine.matchExtractableManagers(
    tree.paths.filter((path) => !IGNORED_PATH.test(path)),
    { customManagers, ...walkConfig },
  );
  // Shallowest first (tree order as the tiebreak) before the cap: GitHub
  // lists the tree lexicographically, so ten `.github/workflows/*.yml`
  // files would otherwise spend the whole budget before `package.json` is
  // even reached.
  const taken = walk.files
    .map((match, index) => ({ match, index, depth: match.path.split("/").length }))
    .toSorted((a, b) => a.depth - b.depth || a.index - b.index)
    .slice(0, MAX_REPO_DEP_FILES)
    .map((entry) => entry.match);
  // The file fetches are independent GETs, issued at a bounded fan-out; the
  // first host failure aborts the rest rather than spending what is left of the
  // rate limit on requests whose answer is already known. Extraction stays
  // sequential below: the engine serializes it (module-level renovate state)
  // against every other engine task.
  const contents = await mapWithLimit(taken, FETCH_CONCURRENCY, async (match) => {
    try {
      return await loadRepoFile({ ...fileRequest, path: match.path }, opts);
    } catch (err) {
      // A 5xx says nothing about the other files, so only this one is unreadable.
      if ((causedStatusCode(err) ?? 0) >= 500) {
        return null;
      }
      throw err;
    }
  });
  const deps: RepoDep[] = [];
  // What each READ file turned into, keyed by path; the files nothing is
  // recorded for are the ones the cap dropped (`not-read` below). Every count
  // a surface prints is derived from this ledger (`lib/discovery-caveats.ts`),
  // never accumulated beside it.
  const read = new Map<string, FileLedger>();
  const record = (outcome: ExtractOutcome): FileRun => {
    if (!outcome.ok) {
      return failedRun(outcome);
    }
    const rows = repoDepsOfFile(outcome.file);
    deps.push(...rows);
    return { status: "extracted", rows: rows.length };
  };
  for (const [index, match] of taken.entries()) {
    const path = match.path;
    const content = contents[index] ?? null;
    if (content === null) {
      read.set(path, { outcome: "unreadable", depCount: 0 });
      continue;
    }
    const runs: FileRun[] = [];
    // Every claiming built-in runs, as in Renovate, and is named: that is the
    // only way to reach a pattern-less one. A custom-only path runs none.
    const builtIn = new Map<string, ExtractOutcome>();
    for (const manager of match.managers) {
      if (!isCustomManagerLabel(manager)) {
        builtIn.set(manager, await engine.extractDeps({ fileName: path, content, manager }));
      }
    }
    // Upstream's supersedes step (poetry over pep621). No lock file is seeded,
    // so the superseding manager always wins.
    const superseded = new Set(
      [...builtIn].flatMap(([manager, outcome]) =>
        outcome.ok ? (ownValue(engine.SUPERSEDES_MANAGERS, manager) ?? []) : [],
      ),
    );
    for (const [manager, outcome] of builtIn) {
      if (!superseded.has(manager)) {
        runs.push(record(outcome));
      }
    }
    // Then every block that claimed it — two regex blocks legitimately both
    // extract from one file, so this is per BLOCK, not per custom label.
    for (const block of match.customBlocks ?? []) {
      const config = customManagers[block];
      if (config !== undefined) {
        runs.push(
          record(await engine.extractCustomDeps({ fileName: path, content, block: config })),
        );
      }
    }
    read.set(path, mergeFileRuns(runs));
  }
  const files: RepoDepFile[] = walk.files.map((match) => ({
    path: match.path,
    managers: match.managers,
    ...(read.get(match.path) ?? NOT_READ),
  }));
  return {
    status: "ready",
    source: { kind: "repo" },
    repo: repo.repo,
    deps,
    files,
    managersConsidered: walk.managersConsidered,
    customManagersConsidered: walk.customManagersConsidered,
    ...(walkConfig.enabled === false ? { repoDisabled: true } : {}),
    truncated: tree.truncated,
    error: null,
  };
}

export function useRepoDeps(
  loadedRepo: LoadedRepo | null,
  customManagers: CustomManagerBlocks,
  walkConfig: ManagerWalkConfig = {},
): RepoDeps {
  // Only a platform the engine can LIST gets a picker at all — for the rest
  // the tab keeps its connect panel instead of a walk that can only throw.
  const listableRepo =
    loadedRepo !== null && isTreeListingPlatform(loadedRepo.platform) ? loadedRepo : null;
  // The report is keyed by the repo it describes: a NEW load doesn't reset
  // anything — a stale report just stops being the displayed view below.
  const [state, setState] = useState<{ key: string; view: RepoDepsView } | null>(null);
  const startedFor = useRef<string | null>(null);
  // Every ensure() start mints an attempt; a settlement whose attempt is no
  // longer current is DROPPED. Without it the single state slot lets a slow,
  // superseded discovery overwrite the fresh view — or strand the tab on the
  // idle fallback forever, since `startedFor` already claims the key and the
  // open-tab effect's retry is a no-op.
  const attempt = useRef(0);
  // The running walk's controller: a new attempt aborts the one it supersedes.
  const running = useRef<AbortController | null>(null);
  const latestRepo = useLatestRef(listableRepo);
  // Read the same way as the repo: the on-open trigger must walk with the
  // blocks the CURRENT run resolved, never a closure's stale set.
  const latestCustom = useLatestRef(customManagers);
  const latestWalkConfig = useLatestRef(walkConfig);
  const currentKey =
    listableRepo === null ? null : discoveryKey(listableRepo, customManagers, walkConfig);

  // Keyed on `currentKey` deliberately (see the header): the callback closes
  // over the very key `view` compares against, so its identity is what tells an
  // already-open door that the report it is waiting for is a different one.
  const ensure = useCallback(() => {
    const repo = latestRepo.current;
    if (repo === null || currentKey === null || startedFor.current === currentKey) {
      return;
    }
    const blocks = latestCustom.current;
    const key = currentKey;
    startedFor.current = key;
    const token = ++attempt.current;
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setState({ key, view: { ...EMPTY_REPO_DEPS, status: "loading", repo: repo.repo } });
    void discover(repo, blocks, latestWalkConfig.current, controller.signal)
      .then((view) => {
        if (attempt.current === token) {
          setState({ key, view });
        }
        return undefined;
      })
      .catch((err: unknown) => {
        if (attempt.current !== token) {
          return;
        }
        // Allow a retry — the failure may be transient (rate limit, network).
        startedFor.current = null;
        // ExternalHostError's own message is the constant
        // "external-host-error"; the cause rides on `.err` — unwrapped here
        // exactly as the load path does.
        setState({
          key,
          view: {
            ...EMPTY_REPO_DEPS,
            status: "error",
            repo: repo.repo,
            error: causedErrorMessage(err),
          },
        });
      });
  }, [latestRepo, latestCustom, latestWalkConfig, currentKey]);

  // The repo label rides on the view even before discovery ran — `repo` being
  // set is what enables the tab that TRIGGERS discovery. Memoized so the
  // run-view provider's identity only moves on a load or an async report.
  const repoName = listableRepo?.repo ?? "";
  const view = useMemo(() => {
    const base = state !== null && state.key === currentKey ? state.view : EMPTY_REPO_DEPS;
    return base.repo === repoName ? base : { ...base, repo: repoName };
  }, [state, currentKey, repoName]);

  return { view, ensure };
}
