import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Script } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CaseSpec, caseTags, renderCase, requireSplit, type SplitSpec } from "./cases.ts";
import { type Discussion, renderDiscussion, toBatches } from "./discussions.ts";
import { armTotal, changedCases, type EvalResult, hurtCases, scoreCases } from "./results.ts";
import { buildSuite, fixturePath } from "./suite.ts";
import { renderTranscript } from "./transcript.ts";
import { toWorkflowScript } from "./workflow-script.ts";
import { run as runNewCases } from "./workflows/new-cases.ts";
import { run as runReview } from "./workflows/review.ts";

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

  it("skips rejected specs", () => {
    writeSpec({ ...SPEC, rejected: "unclear answer" });
    expect(buildSuite(suite)).toEqual({ tune: 0, heldout: 0 });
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

describe("discussions", () => {
  it("marks the accepted answer and reports comments that were not fetched", () => {
    const entry = { author: null, authorAssociation: "NONE", createdAt: "2026-01-02T00:00:00Z" };
    const discussion: Discussion = {
      ...entry,
      number: 7,
      title: "t",
      url: "u",
      closed: false,
      isAnswered: true,
      body: "question",
      category: { name: "Request Help" },
      labels: { nodes: [] },
      answer: { id: "b" },
      comments: {
        totalCount: 3,
        nodes: [
          { ...entry, id: "a", body: "first", replies: { nodes: [{ ...entry, body: "reply" }] } },
          { ...entry, id: "b", body: "second", replies: { nodes: [] } },
        ],
      },
    };
    const text = renderDiscussion(discussion);
    expect(text).toContain("## COMMENT ghost [NONE] 2026-01-02 ***ACCEPTED ANSWER***\nsecond");
    expect(text).toContain("### REPLY ghost [NONE] 2026-01-02\nreply");
    expect(text).toContain("(1 later comments not fetched)");
  });

  it("puts every item into exactly one batch within the limits", () => {
    const items = Array.from({ length: 50 }, (_, id) => ({ id, size: (id % 5) * 40_000 + 10 }));
    const batches = toBatches(items);
    expect(batches.every((batch) => batch.length <= 16)).toBe(true);
    expect(
      batches
        .flat()
        .map((item) => item.id)
        .toSorted((a, b) => a - b),
    ).toEqual(items.map((item) => item.id));
  });
});

describe("renderTranscript", () => {
  it("shows calls, errors and the final reply, but not injected skill text", () => {
    const text = renderTranscript(
      [
        { type: "user", message: { content: [{ type: "text", text: "skill body" }] } },
        {
          type: "assistant",
          message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "a" } }] },
        },
        {
          type: "user",
          message: { content: [{ type: "tool_result", is_error: true, content: "denied" }] },
        },
        { type: "result", result: "done" },
      ]
        .map((line) => JSON.stringify(line))
        .join("\n"),
    );
    expect(text).toBe(
      'CALL Read: {"file_path":"a"}\n\nERROR RESULT: denied\n\n## FINAL REPLY\ndone\n',
    );
  });
});

/** Runs tasks for real; only the agents are fake. */
function stubWorkflow(agent: (prompt: string, options: { phase: string }) => unknown): void {
  vi.stubGlobal(
    "agent",
    vi.fn(async (...args: Parameters<typeof agent>) => agent(...args)),
  );
  vi.stubGlobal("parallel", (tasks: (() => Promise<unknown>)[]) =>
    Promise.all(tasks.map((task) => task())),
  );
  vi.stubGlobal(
    "pipeline",
    (
      items: unknown[],
      first: (item: unknown, original: unknown, i: number) => Promise<unknown>,
      second: (value: unknown, original: unknown, i: number) => Promise<unknown>,
    ) => Promise.all(items.map(async (item, i) => second(await first(item, item, i), item, i))),
  );
  vi.stubGlobal("log", vi.fn());
  vi.stubGlobal("phase", vi.fn());
}

describe("workflows", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["new-cases", "review"])(
    "converts %s to JavaScript the Workflow tool can parse",
    (name) => {
      const source = readFileSync(join(import.meta.dirname, "workflows", `${name}.ts`), "utf8");
      const script = toWorkflowScript(source);
      expect(script).toMatch(/^export const meta = \{/);
      expect(script).toMatch(/\nreturn await run\(args\);\n$/);
      // The tool lifts `meta` out and runs the rest as an async function body.
      const body = script.replace("export const meta", "const meta");
      expect(() => new Script(`(async () => {${body}})`)).not.toThrow();
    },
  );

  it("rejects imports, which the Workflow tool cannot resolve", () => {
    const source = 'export const meta = {};\nimport "x";\nexport async function run() {}';
    expect(() => toWorkflowScript(source)).toThrow(/cannot import/);
  });

  it("returns no proposals for held-out cases and counts grader agreement", async () => {
    stubWorkflow(() => ({ cases: [{ n: 1, with_correct: false, without_correct: true }] }));
    const cases = [{ n: 1, with: true, without: true }];
    const args = { suite: "/s", repo: "/r", runs: "/s/runs", cases, split: "heldout" as const };
    const review = await runReview(args);
    expect(review.stats).toMatchObject({
      broken: [1],
      grader_agreement: 1,
      grader_agreement_of: 2,
    });
    expect(review).not.toHaveProperty("proposals");
  });

  it("keeps gaps of held-out cases out of the result, and reports unverified specs", async () => {
    // 2 and 4 fall into the tuning split, 1 into the held-out one.
    const numbers = [2, 1, 4];
    stubWorkflow((_prompt, { phase }) => {
      switch (phase) {
        case "Triage":
          return {
            items: numbers.map((n) => ({
              n,
              kind: "config-howto",
              scope: "yes",
              topic: "grouping",
              truth: "accepted-answer",
              testable: true,
              value: 5,
            })),
          };
        case "Extract":
          return { cases: numbers.map((n) => ({ n, status: "written", reason: "" })) };
        case "Verify":
          return { verdicts: [2, 1].map((n) => ({ n, verdict: "valid", plugin_gap: "gap" })) };
        default:
          return { items: [] };
      }
    });
    const created = await runNewCases({ suite: "/s", repo: "/r", total: 3, batches: 1 });
    expect(created.triage.map((item) => item.heldout)).toEqual([false, true, false]);
    expect(created.gaps).toEqual([{ n: 2, plugin_gap: "gap" }]);
    expect(created.unverified).toEqual([4]);
  });
});
