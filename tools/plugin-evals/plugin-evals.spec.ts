import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CaseSpec, caseTags, renderCase, requireSplit, type SplitSpec } from "./cases.ts";
import { armTotal, changedCases, type EvalResult, hurtCases, scoreCases } from "./results.ts";
import { buildSuite, fixturePath } from "./suite.ts";

const SPEC: SplitSpec = {
  n: 1,
  url: "https://example.com/1",
  title: 'Group "react"',
  topic: "grouping",
  scope: "yes",
  mode: "edit",
  slug: "group-react",
  skill: "edit-config",
  split: "tune",
  prompt: "Group react.\nThanks",
  files: { "renovate.json": "{}", "src/package.json": "{}" },
  truth: { answer: "Use groupName." },
  must: ["groups react"],
  file_checks: [{ path: "renovate.json", pattern: '"groupName"\\s*:', match: "contains" }],
};

const run = (passed: boolean, error: string | null = null) => ({
  error,
  graders: [
    { passed, scored: true },
    { passed: false, scored: false },
  ],
});
const result = (cases: EvalResult["cases"]) => scoreCases({ cases });

describe("cases", () => {
  it("puts the split into every tag, so a topic filter cannot select held-out cases", () => {
    const tags = caseTags({ ...SPEC, split: "heldout", tags: ["extra"] });
    expect(tags).toEqual([
      "heldout",
      "heldout-yes",
      "heldout-edit",
      "heldout-grouping",
      "heldout-extra",
    ]);
  });

  it("rejects a spec without a split", () => {
    const { split: _split, ...rest } = SPEC;
    expect(() => requireSplit(rest)).toThrow(/spec 1: "split" must be/);
  });

  it("checks the end state only in edit cases", () => {
    expect(renderCase(SPEC)).toContain("name: end-state");
    expect(renderCase(SPEC)).toContain('pattern: "\\"groupName\\"\\\\s*:"');
    expect(renderCase({ ...SPEC, mode: "diagnose" })).not.toMatch(/end-state|file-check/);
  });

  it("keeps multi-line text inside its YAML value", () => {
    const text = renderCase({ ...SPEC, must: ["first\nsecond"] });
    expect(text).toContain('prompt: "Group react.\\nThanks"');
    expect(text).toContain("      - first\n      second\n");
  });
});

describe("buildSuite", () => {
  let suite: string;
  const writeSpec = (spec: CaseSpec): void => {
    mkdirSync(join(suite, "specs"), { recursive: true });
    writeFileSync(join(suite, "specs", `${spec.n}.json`), JSON.stringify(spec));
  };

  beforeEach(() => {
    suite = mkdtempSync(join(tmpdir(), "plugin-evals-"));
  });
  afterEach(() => {
    rmSync(suite, { recursive: true, force: true });
  });

  it("writes cases, fixtures and skill-creator evals, and drops stale cases", () => {
    const stale = join(suite, "plugin/evals/discussions/0-stale");
    mkdirSync(stale, { recursive: true });
    writeSpec(SPEC);
    writeSpec({ ...SPEC, n: 2, split: "heldout" });

    expect(buildSuite(suite)).toEqual({ tune: 1, heldout: 1 });
    expect(existsSync(stale)).toBe(false);
    const dir = join(suite, "plugin/evals/discussions/1-group-react");
    expect(existsSync(join(dir, "fixture/src/package.json"))).toBe(true);
    const evals: unknown = JSON.parse(
      readFileSync(join(suite, "skill-creator/tune/edit-config/evals.json"), "utf8"),
    );
    expect(evals).toMatchObject({ skill_name: "edit-config", evals: [{ id: 1 }] });
  });

  it("keeps the generated files when a spec is invalid", () => {
    writeSpec(SPEC);
    buildSuite(suite);
    const { split: _split, ...rest } = SPEC;
    writeSpec({ ...rest, n: 2 });
    expect(() => buildSuite(suite)).toThrow(/spec 2/);
    expect(existsSync(join(suite, "plugin/evals/discussions/1-group-react/case.yaml"))).toBe(true);
  });

  it("refuses fixture paths outside the fixture folder", () => {
    expect(() => fixturePath("/suite/fixture", "../case.yaml")).toThrow(/leaves its folder/);
    expect(() => fixturePath("/suite/fixture", "/etc/hosts")).toThrow(/leaves its folder/);
    expect(fixturePath("/suite/fixture", ".github/renovate.json")).toBe(
      "/suite/fixture/.github/renovate.json",
    );
  });
});

describe("results", () => {
  it("scores the share of passing runs and ignores unscored graders", () => {
    const scores = result([
      { name: "a", arms: { with: [run(true), run(false)], without: [run(true)] } },
      { name: "b", arms: { with: [run(true, "timeout")] } },
    ]);
    expect(armTotal(scores, "with")).toEqual({ passed: 0.5, cases: 2 });
    expect(armTotal(scores, "without")).toEqual({ passed: 1, cases: 1 });
    expect(hurtCases(scores)).toEqual(["a"]);
  });

  it("compares only cases that both results contain", () => {
    const before = result([
      { name: "a", arms: { with: [run(false)] } },
      { name: "b", arms: { with: [run(true)] } },
    ]);
    const after = result([
      { name: "a", arms: { with: [run(true)] } },
      { name: "b", arms: { with: [run(false)] } },
      { name: "c", arms: { with: [run(true)] } },
    ]);
    expect(changedCases(before, after)).toEqual({ improved: ["a"], regressed: ["b"] });
  });
});
