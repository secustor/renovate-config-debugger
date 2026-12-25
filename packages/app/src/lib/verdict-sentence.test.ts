/**
 * Replay-02 N4/R3: the verdict sentence is the simulator's most-screenshotted
 * string and shipped with no test at all — grammar and scoping defects lived
 * in the one artifact built to be quoted verbatim. Locks the assembled prose
 * (the shared "would" distributing over every positive, the config-scoped
 * automerge parenthetical) and the fail-closed no-input caveat, on
 * hand-written fixtures in the engine's real shapes (same discipline as
 * verdict-threads.test.ts).
 *
 * Roadmap 048: the assertions render through `verdictText`, the same function
 * `rcd simulate` and the MCP `simulate` tool answer with — so these strings
 * are the CLI's strings, not a second spelling of them.
 */
import type {
  ClauseEvaluation,
  MergeStep,
  RuleAttribution,
  RuleEvaluation,
  SimulationResult,
} from "@renovate-config-debugger/engine";
import { describe, expect, test } from "vitest";
import { simResult } from "@tools/test/simulation";
import { buildNoInputCaveat, buildVerdictSegments, verdictText } from "./verdict-sentence";

function simFixture(
  finalDependencyConfig: Record<string, unknown>,
  overrides: Partial<SimulationResult> = {},
): SimulationResult {
  return simResult({ rawFinalConfig: finalDependencyConfig, finalDependencyConfig, ...overrides });
}

function noInputClause(key: string, readFields: string[]): ClauseEvaluation {
  return { key, value: ["x"], state: "no-input", inputValues: {}, readFields };
}

function noMatchClause(key: string): ClauseEvaluation {
  return {
    key,
    value: ["react"],
    state: "no-match",
    inputValues: { packageName: "lodash" },
    readFields: ["packageName"],
  };
}

function noMatchRule(index: number, clauses: ClauseEvaluation[]): RuleEvaluation {
  return { index, verdict: "no-match", clauses, notes: [] };
}

const REPO_ATTRIBUTION = (indices: number[]): RuleAttribution[] =>
  indices.map((index) => ({ index, sourceIndex: index, layer: { kind: "repo" } }));

/** A rule step (or the flatten step) that set each key from undefined. */
function step(kind: MergeStep["kind"], keys: string[], before?: unknown): MergeStep {
  return { kind, before: {}, after: {}, merged: keys.map((key) => ({ key, before })) };
}

function sentence(sim: SimulationResult): string {
  return verdictText(
    buildVerdictSegments(sim, "minor", Object.keys(sim.finalDependencyConfig), null),
  );
}

/** The sentence for a `minor` block that set one option. */
function blockSentence(authoredBlocks: string[]): string {
  return sentence(
    simFixture(
      { rebaseWhen: "never" },
      {
        flattened: { updateType: "minor", merged: [], blocks: {}, authoredBlocks },
        mergeSteps: [step("flatten", ["rebaseWhen"])],
      },
    ),
  );
}

describe("settings the sentence has no clause for", () => {
  test("are named instead of claiming no special handling", () => {
    const sim = simFixture(
      { sourceDirectory: "packages/a", reviewers: ["me"], prConcurrentLimit: 3 },
      { mergeSteps: [step("rule", ["sourceDirectory", "reviewers", "prConcurrentLimit"])] },
    );
    expect(sentence(sim)).toBe(
      "Your matched rules set sourceDirectory, reviewers, prConcurrentLimit for this minor update.",
    );
  });

  test("leave out what the vulnerability alert's own rule set", () => {
    const keys = [{ key: "force" }, { key: "rangeStrategy" }];
    const sim = simFixture(
      {
        isVulnerabilityAlert: true,
        automerge: true,
        force: {},
        rangeStrategy: "bump",
        reviewers: ["me"],
      },
      {
        rules: [
          { index: 1, verdict: "matched", clauses: [], notes: [], merged: keys, synthetic: true },
        ],
        mergeSteps: [step("rule", ["reviewers"]), step("rule", ["force", "rangeStrategy"])],
      },
    );
    expect(sentence(sim)).toBe(
      "This security minor update WOULD automerge. Your matched rules also set reviewers.",
    );
  });

  test("follow the clauses, with an overridden name spelled out", () => {
    const sim = simFixture(
      { automerge: true, packageName: "b" },
      { mergeSteps: [step("rule", ["automerge", "packageName"], "a")] },
    );
    expect(sentence(sim)).toBe(
      "This minor update WOULD automerge. Your matched rules also set packageName: a → b.",
    );
  });

  test("are counted past five", () => {
    const keys = ["a", "b", "c", "d", "e", "f", "g"];
    const sim = simFixture(Object.fromEntries(keys.map((key) => [key, 1])), {
      mergeSteps: [step("rule", keys)],
    });
    expect(sentence(sim)).toContain("set a, b, c, d, e and 2 more for");
  });

  test("count an authored update-type block, but not one of Renovate's own", () => {
    expect(blockSentence(["minor"])).toBe(
      "Your `minor` block sets rebaseWhen for this minor update.",
    );
    expect(blockSentence([])).toContain("gets no special handling");
  });

  test("are left out for an update that is not raised", () => {
    const sim = simFixture(
      { enabled: false, reviewers: ["me"] },
      { mergeSteps: [step("rule", ["enabled", "reviewers"])] },
    );
    expect(sentence(sim)).toBe("This minor update WOULD NOT be raised (disabled).");
  });
});

describe("buildVerdictSegments", () => {
  test("the shared WOULD distributes over every positive, auto-approval included", () => {
    // The replay's broken ordering: automerge + labels + autoApprove read as
    // "would automerge, get labels […], and auto-approval" — a bare noun under
    // a verb-phrase modal.
    const sim = simFixture({ automerge: true, labels: ["deploy_pr"], autoApprove: true });
    expect(verdictText(buildVerdictSegments(sim, "minor", [], null))).toBe(
      "This minor update WOULD automerge, get labels [deploy_pr], and get auto-approval.",
    );
  });

  test("scoped automerge is attributed to the config, with its source preset", () => {
    const sim = simFixture(
      { labels: ["deploy_pr"], autoApprove: true },
      {
        flattened: {
          merged: [],
          blocks: { minor: { automerge: true }, patch: { automerge: true } },
          authoredBlocks: [],
        },
        rules: [
          {
            index: 5,
            verdict: "matched",
            clauses: [],
            notes: [],
            merged: [
              { key: "minor", after: { automerge: true } },
              { key: "patch", after: { automerge: true } },
            ],
          },
        ],
      },
    );
    const attribution: RuleAttribution[] = [
      {
        index: 5,
        sourceIndex: 0,
        layer: { kind: "preset", nodeId: "n1", name: ":automergeMinor" },
      },
    ];
    expect(verdictText(buildVerdictSegments(sim, "major", [], attribution))).toBe(
      "This major update WOULD get labels [deploy_pr] and get auto-approval, " +
        "but WOULD NOT automerge (your config enables automerge only for minor/patch updates — from `:automergeMinor`).",
    );
  });

  test("the credited preset is the body that WROTE the rule, not the extend it came through", () => {
    const sim = simFixture(
      {},
      {
        flattened: { merged: [], blocks: { minor: { automerge: true } }, authoredBlocks: [] },
        rules: [
          {
            index: 5,
            verdict: "matched",
            clauses: [],
            notes: [],
            merged: [{ key: "minor", after: { automerge: true } }],
          },
        ],
      },
    );
    const attribution: RuleAttribution[] = [
      {
        index: 5,
        sourceIndex: 0,
        layer: { kind: "preset", nodeId: "n1", name: "config:best-practices" },
        writtenBy: { nodeId: "n2", name: ":automergeMinor", sourceIndex: 0 },
      },
    ];
    expect(verdictText(buildVerdictSegments(sim, "major", [], attribution))).toContain(
      "from `:automergeMinor`",
    );
  });

  test("scoped automerge without a traceable source stays uncredited", () => {
    const sim = simFixture(
      {},
      {
        flattened: { merged: [], blocks: { minor: { automerge: true } }, authoredBlocks: [] },
      },
    );
    expect(verdictText(buildVerdictSegments(sim, "major", [], null))).toBe(
      "This major update WOULD NOT automerge (your config enables automerge only for minor updates).",
    );
  });

  test("names what the manager block set", () => {
    const layers: SimulationResult["layers"] = [
      {
        source: "manager",
        name: "npm",
        merged: [{ key: "rangeStrategy" }, { key: "prBodyDefinitions" }],
        authored: ["rangeStrategy"],
      },
    ];
    const config = { rangeStrategy: "bump", prBodyDefinitions: {} };
    expect(sentence(simFixture(config, { layers }))).toBe(
      "Your `npm` block sets rangeStrategy for this minor update.",
    );
    const mergeSteps = [step("rule", ["reviewers"])];
    expect(sentence(simFixture({ ...config, reviewers: ["a"] }, { layers, mergeSteps }))).toBe(
      "Your config sets rangeStrategy, reviewers for this minor update.",
    );
  });

  test("a replacement is not grouped, whatever groupName says", () => {
    const flattened = { updateType: "replacement", merged: [], blocks: {}, authoredBlocks: [] };
    const sim = simFixture({ groupName: "all" }, { flattened });
    expect(verdictText(buildVerdictSegments(sim, "replacement", ["groupName"], null))).toBe(
      'This replacement update WOULD NOT be grouped as "all" (Renovate ignores groupName for a replacement).',
    );
  });

  test("nothing special renders the defaults sentence", () => {
    expect(verdictText(buildVerdictSegments(simFixture({}), "patch", [], null))).toBe(
      "This patch update gets no special handling from your matched rules — the defaults apply.",
    );
  });
});

describe("buildNoInputCaveat", () => {
  test("names every unset field behind a repo rule's fail-closed no-match", () => {
    // Two different fields on purpose: the caveat is field-agnostic, and must
    // not regress into sourceUrl-only handling.
    const sim = simFixture(
      {},
      {
        rules: [
          noMatchRule(0, [noInputClause("matchSourceUrls", ["sourceUrl"])]),
          noMatchRule(1, [noInputClause("matchCategories", ["categories"])]),
          noMatchRule(2, [noMatchClause("matchPackageNames")]),
        ],
      },
    );
    expect(buildNoInputCaveat(sim, REPO_ATTRIBUTION([0, 1, 2]))).toBe(
      "2 of your rules failed only because a field was left unset in this simulation " +
        "(sourceUrl, categories) — this result may not reflect a real Renovate run.",
    );
  });

  test("a rule that also mismatched real data earns no caveat", () => {
    const sim = simFixture(
      {},
      {
        rules: [
          noMatchRule(0, [
            noInputClause("matchSourceUrls", ["sourceUrl"]),
            noMatchClause("matchPackageNames"),
          ]),
        ],
      },
    );
    expect(buildNoInputCaveat(sim, REPO_ATTRIBUTION([0]))).toBeUndefined();
  });

  test("preset rules failing on unset side-channel fields are not a signal", () => {
    const sim = simFixture(
      {},
      { rules: [noMatchRule(0, [noInputClause("matchSourceUrls", ["sourceUrl"])])] },
    );
    const presetAttribution: RuleAttribution[] = [
      {
        index: 0,
        sourceIndex: 0,
        layer: { kind: "preset", nodeId: "n1", name: "config:recommended" },
      },
    ];
    expect(buildNoInputCaveat(sim, presetAttribution)).toBeUndefined();
    expect(buildNoInputCaveat(sim, null)).toBeUndefined();
  });
});
