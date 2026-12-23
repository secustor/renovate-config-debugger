/**
 * Runs `claude plugin eval` on a suite with both plugins and the real MCP server.
 *
 * Usage: `pnpm evals:run <suite folder> <result.json> [claude plugin eval flags]`
 * A relative result path is resolved against the suite folder. Costs real
 * tokens: filter with `--case` or `--tag`, and cap with `--max-cost-usd`.
 *
 * Env: EVAL_MODEL, EVAL_JUDGE, EVAL_JOBS.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { RCD_TOOL_PREFIX } from "./cases.ts";

const DEFAULT_MODEL = "claude-sonnet-5-6";

const [suite, result, ...flags] = process.argv.slice(2);
if (!suite || !result || result.startsWith("-")) {
  throw new Error("usage: pnpm evals:run <suite folder> <result.json> [claude plugin eval flags]");
}

const resultPath = resolve(suite, result);
mkdirSync(dirname(resultPath), { recursive: true });

const { EVAL_MODEL, EVAL_JUDGE, EVAL_JOBS, PATH } = process.env;

const { status, error } = spawnSync(
  "claude",
  [
    "plugin",
    "eval",
    join(resolve(suite), "plugin"),
    "--trust-plugin",
    "--scaffold",
    "--allow-real-servers",
    "--no-publish",
    "--model",
    EVAL_MODEL ?? DEFAULT_MODEL,
    "--judge-model",
    EVAL_JUDGE ?? DEFAULT_MODEL,
    "--concurrency",
    EVAL_JOBS ?? "4",
    "--json",
    resultPath,
    ...flags,
    // Last, because it takes a list and would swallow whatever follows.
    "--allow-tools",
    "Write",
    "Edit",
    `${RCD_TOOL_PREFIX}*`,
  ],
  {
    stdio: "inherit",
    // A run gets a temporary HOME, where a mise or nvm shim cannot find node.
    env: { ...process.env, PATH: [dirname(process.execPath), PATH ?? ""].join(delimiter) },
  },
);

if (error) {
  throw error;
}
process.exitCode = status ?? 1;
