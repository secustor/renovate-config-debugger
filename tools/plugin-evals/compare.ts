/**
 * Prints pass counts per arm, and case-level changes against an older result.
 *
 * Usage: `pnpm evals:compare <suite folder> <new.json> [old.json]`
 * Relative result paths are resolved against the suite folder.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ARMS, armTotal, changedCases, type EvalResult, hurtCases, scoreCases } from "./results.ts";

const [suite, newer, older] = process.argv.slice(2);
if (!suite || !newer) {
  throw new Error("usage: pnpm evals:compare <suite folder> <new.json> [old.json]");
}

function load(file: string): ReturnType<typeof scoreCases> {
  return scoreCases(JSON.parse(readFileSync(resolve(suite ?? "", file), "utf8")) as EvalResult);
}

function print(label: string, names: string[]): void {
  process.stdout.write(`${label}: ${names.join(", ") || "none"}\n`);
}

const scores = load(newer);
for (const arm of ARMS) {
  const { passed, cases } = armTotal(scores, arm);
  if (cases > 0) {
    process.stdout.write(`${arm.padEnd(8)} ${passed.toFixed(1)} / ${cases}\n`);
  }
}
print("worse than without", hurtCases(scores));

if (older) {
  const { improved, regressed } = changedCases(load(older), scores);
  print("improved", improved);
  print("regressed", regressed);
}
