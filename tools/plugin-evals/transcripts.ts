/**
 * Renders the first run of each case and arm for review, without the automatic verdicts.
 *
 * Usage: `pnpm evals:transcripts <suite folder> <result.json>` (the run needs `--keep-temp`)
 * Prints the args for the skill's `review.js` workflow.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { repoRoot } from "../release/workspace.ts";
import { ARMS, type EvalResult, runPassed } from "./results.ts";
import { renderTranscript } from "./transcript.ts";

const [suite, resultFile] = process.argv.slice(2);
if (!suite || !resultFile) {
  throw new Error("usage: pnpm evals:transcripts <suite folder> <result.json>");
}

const root = resolve(suite);
const result = JSON.parse(readFileSync(resolve(root, resultFile), "utf8")) as EvalResult;
const dir = join(root, "work", "runs", basename(resultFile, ".json"));
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const cases = result.cases.flatMap(({ name, arms }) => {
  const n = Number.parseInt(name, 10);
  const automatic: Record<string, boolean> = {};
  for (const arm of ARMS) {
    const run = arms[arm]?.[0];
    if (!run) {
      continue;
    }
    if (!run.tracePath || !existsSync(run.tracePath)) {
      throw new Error(`${name}: trace of the "${arm}" arm is gone; run again with --keep-temp`);
    }
    writeFileSync(
      join(dir, `${n}.${arm}.md`),
      renderTranscript(readFileSync(run.tracePath, "utf8")),
    );
    automatic[arm] = runPassed(run);
  }
  // The review compares both arms, so a single-arm case has nothing to compare.
  return ARMS.every((arm) => arm in automatic) ? [{ n, ...automatic }] : [];
});
process.stdout.write(`${JSON.stringify({ suite: root, repo: repoRoot, runs: dir, cases })}\n`);
