/** Reads a suite folder's specs and writes the generated files next to them. */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  type CaseSpec,
  caseName,
  renderCase,
  requireSplit,
  skillCreatorEval,
  type Split,
  SPLITS,
  type SplitSpec,
} from "./cases.ts";

/** The eval runner only accepts a Bash script here, so this one file stays shell. */
const SCAFFOLD = `#!/usr/bin/env bash
set -euo pipefail
cp -R "$(cd "$(dirname "$0")" && pwd)/fixture/." .
`;

function readSpecs(dir: string): SplitSpec[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".json"))
    .map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")) as CaseSpec)
    .filter((spec) => !spec.rejected)
    .map(requireSplit)
    .toSorted((a, b) => a.n - b.n);
}

function writeFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Fixture paths come from spec text, so they must not leave the fixture folder. */
export function fixturePath(root: string, file: string): string {
  const path = resolve(root, file);
  if (path === resolve(root) || relative(root, path).split(sep)[0] === "..") {
    throw new Error(`fixture path leaves its folder: ${file}`);
  }
  return path;
}

function writeCase(casesDir: string, spec: SplitSpec): string[] {
  const dir = join(casesDir, caseName(spec));
  const fixtures = Object.entries(spec.files).map(([file, text]) => {
    const path = fixturePath(join(dir, "fixture"), file);
    writeFile(path, text);
    return path;
  });
  // `cp` needs the folder even when a case has no files.
  mkdirSync(join(dir, "fixture"), { recursive: true });
  writeFile(join(dir, "scaffold.sh"), SCAFFOLD);
  writeFile(join(dir, "case.yaml"), renderCase(spec));
  return fixtures;
}

/** `evals.json` and trigger queries per split and skill, for the skill-creator skill. */
function writeSkillCreator(dir: string, specs: SplitSpec[], fixtures: Map<number, string[]>): void {
  const skills = new Set(specs.map((spec) => spec.skill).filter((skill) => skill !== "none"));
  for (const split of SPLITS) {
    const rows = specs.filter((spec) => spec.split === split);
    for (const skill of skills) {
      const evals = rows
        .filter((spec) => spec.skill === skill)
        .map((spec) => skillCreatorEval(spec, fixtures.get(spec.n) ?? []));
      const triggers = rows.map((spec) => ({
        query: spec.prompt,
        should_trigger: spec.skill === skill,
      }));
      const out = join(dir, split, skill);
      writeFile(join(out, "evals.json"), JSON.stringify({ skill_name: skill, evals }, null, 2));
      writeFile(join(out, "trigger-evals.json"), JSON.stringify(triggers, null, 2));
    }
  }
}

export function buildSuite(suite: string): Record<Split, number> {
  const root = resolve(suite);
  // Read everything first: a broken spec must not cost the generated files.
  const specs = readSpecs(join(root, "specs"));
  const casesDir = join(root, "plugin", "evals", "discussions");
  const skillCreatorDir = join(root, "skill-creator");
  rmSync(casesDir, { recursive: true, force: true });
  rmSync(skillCreatorDir, { recursive: true, force: true });

  const fixtures = new Map(specs.map((spec) => [spec.n, writeCase(casesDir, spec)]));
  writeSkillCreator(skillCreatorDir, specs, fixtures);
  return {
    tune: specs.filter((spec) => spec.split === "tune").length,
    heldout: specs.filter((spec) => spec.split === "heldout").length,
  };
}
