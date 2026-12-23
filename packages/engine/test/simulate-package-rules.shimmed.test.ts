/**
 * Shimmed-project tests for the roadmap 006 packageRules simulator. The
 * strongest assertion is oracle parity: for rules without matchConfidence the
 * simulator's rawFinalConfig must equal what Renovate's REAL
 * `applyPackageRules` computes over the same input (run through the same
 * shimmed module graph). A golden twin (simulate-package-rules.node.test.ts)
 * asserts the same parity unshimmed.
 */
import { describe, expect, it } from "vitest";
import type { DependencyDescriptor } from "../src/index";
import { simulatePackageRules, UPDATE_TYPE_KEYS } from "../src/index";
import { getDefaultConfig, mergeChildConfig } from "../src/renovate-adapter";
import { npmDep, oracleInput, oracleUpdate } from "./helpers";
import { BRANCH_CASES } from "./branch-cases";
import { SIMULATE_CASES } from "./simulate-cases";

/** Strip a raw config to the display config exactly as the simulator does. */
function toDisplay(
  raw: Record<string, unknown>,
  dep: DependencyDescriptor,
): Record<string, unknown> {
  const depFields = oracleInput({}, dep);
  const out = { ...raw };
  delete out.packageRules;
  for (const key of UPDATE_TYPE_KEYS) {
    delete out[key];
  }
  if (Array.isArray(out.addLabels)) {
    out.addLabels = [...new Set(out.addLabels)];
  }
  for (const [key, value] of Object.entries(depFields)) {
    if (value !== undefined && key in out && JSON.stringify(out[key]) === JSON.stringify(value)) {
      delete out[key];
    }
  }
  return out;
}

/** One rule on `npmDep`, with every note it produced. */
async function simulateRule(rule: Record<string, unknown>, manager = "npm") {
  const result = await simulatePackageRules({
    config: { packageRules: [rule] },
    dep: { ...npmDep, manager },
  });
  return { result, notes: [...(result.rules[0]?.notes ?? []), ...result.notes].join("\n") };
}

describe("simulatePackageRules", () => {
  it("reports clause tri-state: matched, no-match, and absent clauses omitted", async () => {
    const config = {
      packageRules: [
        { matchPackageNames: ["lodash"], matchDatasources: ["npm"], automerge: true },
        { matchPackageNames: ["react"], labels: ["react"] },
      ],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.rules).toHaveLength(2);

    const [first, second] = result.rules;
    expect(first?.verdict).toBe("matched");
    // registry order: datasources before package names
    expect(first?.clauses.map((c) => [c.key, c.state])).toEqual([
      ["matchDatasources", "matched"],
      ["matchPackageNames", "matched"],
    ]);
    expect(first?.clauses[1]?.inputValues).toEqual({ packageName: "lodash" });
    expect(first?.merged?.some((m) => m.key === "automerge" && m.after === true)).toBe(true);

    expect(second?.verdict).toBe("no-match");
    expect(second?.clauses).toEqual([
      expect.objectContaining({ key: "matchPackageNames", state: "no-match" }),
    ]);
    expect(second?.merged).toBeUndefined();

    expect(result.finalDependencyConfig.automerge).toBe(true);
    expect(result.finalDependencyConfig).not.toHaveProperty("labels");
    expect(result.finalDependencyConfig).not.toHaveProperty("packageRules");
    // unchanged synthetic dep fields are stripped from the display config
    expect(result.finalDependencyConfig).not.toHaveProperty("packageName");
  });

  it("honors !-prefixed exclusion patterns inside match* arrays", async () => {
    const config = {
      packageRules: [{ matchPackageNames: ["*", "!lodash"], labels: ["not-lodash"] }],
    };
    const excluded = await simulatePackageRules({ config, dep: npmDep });
    expect(excluded.rules[0]?.verdict).toBe("no-match");

    const other = await simulatePackageRules({
      config,
      dep: { ...npmDep, packageName: "react", depName: undefined },
    });
    expect(other.rules[0]?.verdict).toBe("matched");
    expect(other.rawFinalConfig.labels).toEqual(["not-lodash"]);
  });

  it("evaluates matchCurrentVersion ranges through the real versioning modules", async () => {
    const config = {
      packageRules: [
        { matchCurrentVersion: "<5", labels: ["below-5"] },
        { matchCurrentVersion: "<4", labels: ["below-4"] },
      ],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.rules[0]?.verdict).toBe("matched");
    expect(result.rules[1]?.verdict).toBe("no-match");
    expect(result.rawFinalConfig.labels).toEqual(["below-5"]);
  });

  it("reports conda versioning as a clause error (WASM parser shimmed out of the browser)", async () => {
    const config = {
      packageRules: [{ matchCurrentVersion: ">=1.0", labels: ["conda"] }],
    };
    const result = await simulatePackageRules({
      config,
      dep: { ...npmDep, versioning: "conda", currentValue: "1.2.3" },
    });
    expect(result.rules[0]?.verdict).toBe("no-match");
    const clause = result.rules[0]?.clauses[0];
    expect(clause?.state).toBe("error");
    expect(clause?.note).toMatch(/conda versioning is not supported in the browser/);
    // Roadmap 073: the rule wears an ordinary `no-match`, so the fact that it
    // could not be EVALUATED has to leave the row — every scoped view drops
    // the rows and none may drop this.
    expect(result.evaluationErrors).toMatchObject({
      rules: 1,
      selectors: ["matchCurrentVersion"],
      sampleRuleIndexes: [0],
    });
    expect(result.evaluationErrors.note).toContain("could not be EVALUATED");
    expect(result.evaluationErrors.note).toContain("may not reflect a real Renovate run");
    // …and it is NOT counted as a rule an unset dependency field cost: setting
    // a field would not decide a matcher that throws.
    expect(result.missingInputs.rules).toBe(0);
  });

  /** The other side of the aggregate: a run whose every clause was evaluated
   *  says so with an empty summary rather than by omitting the key. */
  it("reports no evaluation errors when every matcher answered", async () => {
    const result = await simulatePackageRules({
      config: { packageRules: [{ matchPackageNames: ["react"], labels: ["ui"] }] },
      dep: npmDep,
    });
    expect(result.evaluationErrors).toEqual({
      rules: 0,
      selectors: [],
      messages: [],
      sampleRuleIndexes: [],
    });
  });

  it("matches bump updates via matchUpdateTypes + isBump", async () => {
    const config = { packageRules: [{ matchUpdateTypes: ["bump"], automerge: true }] };
    const bump = await simulatePackageRules({
      config,
      dep: { ...npmDep, updateType: "minor", isBump: true },
    });
    expect(bump.rules[0]?.verdict).toBe("matched");

    const plain = await simulatePackageRules({
      config,
      dep: { ...npmDep, updateType: "minor" },
    });
    expect(plain.rules[0]?.verdict).toBe("no-match");
  });

  it("merges multiple matching rules cumulatively, in order", async () => {
    const config = {
      packageRules: [
        { matchManagers: ["npm"], automerge: false, addLabels: ["from-first"] },
        { matchDatasources: ["npm"], automerge: true, addLabels: ["from-second"] },
      ],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.rules.map((r) => r.verdict)).toEqual(["matched", "matched"]);
    // scalar: the later rule wins; mergeable list: concatenated in order
    expect(result.rawFinalConfig.automerge).toBe(true);
    expect(result.finalDependencyConfig.addLabels).toEqual(["from-first", "from-second"]);
    const second = result.rules[1];
    expect(second?.merged?.find((m) => m.key === "automerge")).toEqual({
      key: "automerge",
      before: false,
      after: true,
    });
  });

  it("reports matchConfidence rules as not simulated instead of deciding them", async () => {
    const config = {
      packageRules: [
        {
          matchConfidence: ["high"],
          matchPackageNames: ["lodash"],
          automerge: true,
        },
      ],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.rules[0]?.verdict).toBe("not-simulated");
    const clause = result.rules[0]?.clauses.find((c) => c.key === "matchConfidence");
    expect(clause?.state).toBe("not-simulated");
    expect(clause?.note).toMatch(/Merge Confidence API token/);
    // the rule never merges, and the caveat is surfaced at result level
    expect(result.rawFinalConfig.automerge).toBeUndefined();
    expect(result.notes.some((n) => n.includes("MISSING_API_CREDENTIALS"))).toBe(true);
  });

  it("reports a null-returning clause as not-applicable (skipped), like upstream", async () => {
    const config = {
      packageRules: [
        {
          matchPackageNames: ["lodash"],
          matchCurrentAge: "gibberish",
          labels: ["aged"],
        },
      ],
    };
    const result = await simulatePackageRules({
      config,
      dep: { ...npmDep, currentVersionTimestamp: "2020-01-01T00:00:00.000Z" },
    });
    const clause = result.rules[0]?.clauses.find((c) => c.key === "matchCurrentAge");
    expect(clause?.state).toBe("not-applicable");
    // upstream skips null even for present clauses — the rule still matches
    expect(result.rules[0]?.verdict).toBe("matched");
    expect(result.rawFinalConfig.labels).toEqual(["aged"]);
  });

  it("distinguishes a real mismatch (no-match) from a fail-closed missing input (no-input)", async () => {
    const config = {
      packageRules: [{ matchSourceUrls: ["https://github.com/facebook/react"], labels: ["fb"] }],
    };

    // sourceUrl set but different → a genuine no-match against a named input.
    const mismatch = await simulatePackageRules({
      config,
      dep: { ...npmDep, sourceUrl: "https://github.com/react/react" },
    });
    const mismatchClause = mismatch.rules[0]?.clauses[0];
    expect(mismatchClause?.state).toBe("no-match");
    expect(mismatchClause?.inputValues).toEqual({ sourceUrl: "https://github.com/react/react" });
    expect(mismatch.rules[0]?.verdict).toBe("no-match");

    // sourceUrl absent → upstream's `if (!sourceUrl) return false` fail-closed
    // branch: reported as no-input, naming the missing field, still no-match.
    const missing = await simulatePackageRules({ config, dep: npmDep });
    const missingClause = missing.rules[0]?.clauses[0];
    expect(missingClause?.state).toBe("no-input");
    expect(missingClause?.inputValues).toEqual({});
    expect(missingClause?.readFields).toContain("sourceUrl");
    expect(missingClause?.note).toMatch(
      /evaluated false — the simulated dependency has no sourceUrl \(Renovate treats a missing value as a non-match\)/,
    );
    expect(missing.rules[0]?.verdict).toBe("no-match");

    // Both rules end at the same rule-level verdict, so the fail-closed half is
    // summarized on the RESULT — outside the array every scoped view filters.
    // Asserted identically in the golden twin: the shims must not move a byte
    // of it.
    expect(mismatch.missingInputs).toEqual({ rules: 0, groups: [] });
    expect(missing.missingInputs.rules).toBe(1);
    expect(missing.missingInputs.groups).toEqual([
      {
        fields: ["sourceUrl"],
        fieldList: "sourceUrl",
        selectors: ["matchSourceUrls"],
        rules: 1,
        sampleRuleIndexes: [0],
      },
    ]);
    expect(missing.missingInputs.note).toBe(
      "1 of 1 rule could not match because the simulated dependency has no sourceUrl — " +
        "Renovate treats a missing value as a non-match. Set sourceUrl on the dependency if " +
        "you expected these rules to fire.",
    );

    // oracle parity is unaffected by the finer reporting.
    for (const [dep, sim] of [
      [{ ...npmDep, sourceUrl: "https://github.com/react/react" }, mismatch],
      [npmDep, missing],
    ] as const) {
      const oracle = await oracleUpdate(config, dep);
      expect(sim.rawFinalConfig).toEqual(oracle);
    }
  });

  it("evaluates matchJsonata against the whole input config", async () => {
    const config = {
      schedule: ["before 5am"],
      packageRules: [{ matchJsonata: ["manager = 'npm' and schedule"], labels: ["jsonata"] }],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.rules[0]?.verdict).toBe("matched");
    expect(result.rawFinalConfig.labels).toEqual(["jsonata"]);
  });

  it("matches Renovate's real applyPackageRules output (oracle parity)", async () => {
    const config = {
      groupSlug: "pre-existing",
      enabled: true,
      packageRules: [
        { matchPackageNames: ["*", "!react"], addLabels: ["all-but-react"] },
        { matchCurrentVersion: "<5", matchUpdateTypes: ["patch", "minor"], automerge: true },
        { matchDatasources: ["npm"], groupName: "My NPM Packages" },
        { matchPackageNames: ["lodash"], overrideDatasource: "github-tags", enabled: false },
        { matchCurrentAge: "gibberish", matchManagers: ["npm"], prPriority: 5 },
        { matchDepTypes: ["devDependencies"], labels: ["dev-only"] },
      ],
    };
    const dep: DependencyDescriptor = {
      ...npmDep,
      currentVersionTimestamp: "2020-01-01T00:00:00.000Z",
    };
    const simulated = await simulatePackageRules({ config, dep });
    const oracle = await oracleUpdate(config, dep);
    expect(simulated.rawFinalConfig).toEqual(oracle);
    // spot-check the interesting bits actually exercised the merge tail
    expect(oracle.groupSlug).toBe("my-npm-packages");
    expect(oracle.datasource).toBe("github-tags");
    expect(oracle.skipReason).toBe("package-rules");
    expect(oracle.prPriority).toBe(5);
  });

  it("flattens the update-type block, matching upstream flattenUpdates (oracle parity)", async () => {
    const config = {
      automerge: false,
      packageRules: [
        {
          matchPackageNames: ["lodash"],
          addLabels: ["deploy_pr"],
          autoApprove: true,
          minor: { automerge: true },
          patch: { automerge: true },
        },
      ],
    };

    // minor update: automerge is scoped to minor/patch, so it flattens to true.
    const minorDep: DependencyDescriptor = { ...npmDep, updateType: "minor" };
    const minor = await simulatePackageRules({ config, dep: minorDep });
    const minorOracle = await oracleUpdate(config, minorDep);
    expect(minor.finalDependencyConfig).toEqual(toDisplay(minorOracle, minorDep));
    expect(minor.finalDependencyConfig.automerge).toBe(true);
    // the flattening is recorded for the UI
    expect(minor.flattened.updateType).toBe("minor");
    expect(minor.flattened.merged).toContainEqual({
      key: "automerge",
      before: false,
      after: true,
    });
    expect(Object.keys(minor.flattened.blocks).toSorted()).toEqual(["minor", "patch"]);
    // update-type blocks are dropped from the display config, like upstream
    expect(minor.finalDependencyConfig).not.toHaveProperty("minor");
    expect(minor.finalDependencyConfig).not.toHaveProperty("patch");

    // major update: no major block, so automerge stays false — the contrast
    // the persona study found impossible before flattening.
    const majorDep: DependencyDescriptor = { ...npmDep, updateType: "major" };
    const major = await simulatePackageRules({ config, dep: majorDep });
    const majorOracle = await oracleUpdate(config, majorDep);
    expect(major.finalDependencyConfig).toEqual(toDisplay(majorOracle, majorDep));
    expect(major.finalDependencyConfig.automerge).toBe(false);
    expect(major.flattened.merged).toEqual([]);
    // rule-level (non-scoped) settings still apply to the major update
    expect(major.finalDependencyConfig.addLabels).toEqual(["deploy_pr"]);
    expect(major.finalDependencyConfig.autoApprove).toBe(true);
  });

  /**
   * Roadmap 047: `flattened.authoredBlocks` should only name update-type
   * blocks a human actually put content in, not every block Renovate's own
   * defaults declare (major/minor/patch default to `{}` on every config, so
   * "present" is true on nearly every run).
   */
  it("reports authoredBlocks empty when the config has no update-type blocks at all", async () => {
    const config = { packageRules: [] };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.flattened.authoredBlocks).toEqual([]);
  });

  it("reports a block as authored only when its content differs from Renovate's defaults", async () => {
    const config = {
      // no packageRules needed — the block is on the base config itself.
      minor: { automerge: true },
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.flattened.blocks.minor).toEqual({ automerge: true });
    expect(result.flattened.authoredBlocks).toEqual(["minor"]);
  });

  /**
   * Roadmap 038: the groupSlug derivation used to `String(groupName)` before
   * slugifying, so an object-valued groupName — trivially reachable from user
   * config — produced the nonsense slug `objectobject`. Upstream never gets
   * there: it hands groupName straight to `slugify`, which throws on a
   * non-string. The simulator now leaves groupSlug alone instead.
   */
  it("does not derive a groupSlug from a non-string groupName", async () => {
    const config = {
      groupSlug: "pre-existing",
      packageRules: [{ matchDatasources: ["npm"], groupName: { en: "My NPM Packages" } }],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.rules[0]?.verdict).toBe("matched");
    // the pre-existing slug survives untouched — no `objectobject`
    expect(result.rawFinalConfig.groupSlug).toBe("pre-existing");
    expect(result.rules[0]?.notes.some((n) => n.includes("groupName is not a string"))).toBe(true);

    // …and the string case still derives one, so the guard didn't disable it
    const ok = await simulatePackageRules({
      config: {
        groupSlug: "pre-existing",
        packageRules: [{ matchDatasources: ["npm"], groupName: "My NPM Packages" }],
      },
      dep: npmDep,
    });
    expect(ok.rawFinalConfig.groupSlug).toBe("my-npm-packages");
  });

  it("surfaces validateConfig messages for a bogus matcher key", async () => {
    const config = {
      packageRules: [{ matchFoo: ["x"], matchPackageNames: ["lodash"], automerge: true }],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    const all = [...result.errors, ...result.warnings];
    expect(all.some((m) => m.message.includes("matchFoo"))).toBe(true);
    // the unknown selector is also flagged on the rule itself
    expect(result.rules[0]?.notes.some((n) => n.includes("matchFoo"))).toBe(true);
    // …but, like upstream, it does not influence matching
    expect(result.rules[0]?.verdict).toBe("matched");
  });

  it("returns an empty simulation for a config without packageRules", async () => {
    const result = await simulatePackageRules({ config: { automerge: true }, dep: npmDep });
    expect(result.rules).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.finalDependencyConfig.automerge).toBe(true);
  });

  /**
   * Roadmap 044: the merge sequence is recorded with FULL before/after config
   * snapshots — one step per MATCHING rule (non-matching rules merge nothing
   * and get none) plus the synthetic update-type flattening step — so the app's
   * stepper can derive both the per-step and the cumulative diff from it.
   */
  it("records a before/after snapshot per matching rule merge plus the flatten step", async () => {
    const config = {
      packageRules: [
        { matchManagers: ["npm"], automerge: false, addLabels: ["from-first"] },
        { matchPackageNames: ["react"], labels: ["never-applied"] },
        { matchDatasources: ["npm"], addLabels: ["from-second"], minor: { automerge: true } },
      ],
    };
    const minorDep: DependencyDescriptor = { ...npmDep, updateType: "minor" };
    const result = await simulatePackageRules({ config, dep: minorDep });
    expect(result.rules.map((r) => r.verdict)).toEqual(["matched", "no-match", "matched"]);

    const steps = result.mergeSteps;
    // Two matching rules, in order, then the flattening, then the one rule that
    // changes something again. Labels a second pass repeats are no step.
    expect(steps.map((s) => s.kind)).toEqual(["rule", "rule", "flatten", "rule"]);
    expect(steps.map((s) => s.ruleIndex)).toEqual([0, 2, undefined, 0]);
    expect(steps.map((s) => s.pass)).toEqual([1, 1, undefined, 2]);
    expect(steps[3]?.merged).toEqual([{ key: "automerge", before: true, after: false }]);
    expect(steps[2]?.updateType).toBe("minor");

    // Step 0 starts from the pre-rules base: the effective config with the
    // dependency's fields layered on, exactly upstream's PackageRuleInputConfig.
    expect(steps[0]?.before).toEqual(oracleInput(config, minorDep));
    expect(steps[0]?.before).not.toHaveProperty("automerge");
    expect(steps[0]?.after.automerge).toBe(false);
    expect(steps[0]?.after.addLabels).toEqual(["from-first"]);

    // Contiguous: each step's `after` is the next step's `before`, which is what
    // makes the cumulative diff (step 0's `before` → step N's `after`) exact.
    for (const [i, step] of steps.slice(0, -1).entries()) {
      expect(step.after).toEqual(steps[i + 1]?.before);
      // …but a distinct snapshot, never the same object aliased twice.
      expect(step.after).not.toBe(steps[i + 1]?.before);
    }

    // The second matching rule concatenates the mergeable list and carries the
    // update-type block that only the flattening resolves.
    expect(steps[1]?.after.addLabels).toEqual(["from-first", "from-second"]);
    expect(steps[1]?.after.automerge).toBe(false);
    expect(steps[1]?.after.minor).toEqual({ automerge: true });

    // The flatten step merges the `minor` block up and drops every update-type
    // block — both halves of what upstream `flattenUpdates` does.
    expect(steps[2]?.before.minor).toEqual({ automerge: true });
    expect(steps[2]?.after).not.toHaveProperty("minor");
    expect(steps[2]?.after.automerge).toBe(true);

    // Each step's changed-key list is the one the rest of the result reports.
    expect(result.rules[0]?.notes.join(" ")).toContain("set `automerge` again in the second pass");
    expect(steps[1]?.merged).toEqual(result.rules[2]?.merged);
    expect(steps[2]?.merged).toEqual(result.flattened.merged);
    expect(steps[2]?.merged).toContainEqual({ key: "automerge", before: false, after: true });

    // The last step's `after` IS the final per-dependency config (modulo the
    // display stripping the simulator already does).
    const last = steps[steps.length - 1];
    expect(toDisplay(last?.after ?? {}, minorDep)).toEqual(result.finalDependencyConfig);
  });

  it("leaves out second-pass writes that end where the first pass did", async () => {
    const config = {
      packageRules: [
        { matchManagers: ["npm"], automerge: false, addLabels: ["a"] },
        { matchDatasources: ["npm"], automerge: true },
      ],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.mergeSteps.map((s) => s.ruleIndex)).toEqual([0, 1]);
    expect(result.rules.flatMap((rule) => rule.notes)).toEqual([]);
    expect(result.finalDependencyConfig).toEqual({ automerge: true, addLabels: ["a"] });
  });

  it("explains what an override template cannot do", async () => {
    const broken = await simulateRule({ overridePackageName: "{{#if}}" });
    expect(broken.result.rawFinalConfig.packageName).toBe("{{#if}}");
    expect(broken.notes).toContain("overridePackageName is not a valid template");

    const unknown = await simulateRule({ overridePackageName: "x{{registryUrl}}" });
    expect(unknown.result.rawFinalConfig.packageName).toBe("x");
    expect(unknown.notes).toContain("reads `registryUrl`, which Renovate does not offer");

    const twice = await simulateRule({ overridePackageName: "m/{{packageName}}" });
    expect(twice.notes).toContain("looks the package up as `m/lodash`");

    const renamed = { overrideDepName: "other" };
    expect((await simulateRule(renamed)).notes).not.toContain("auto-replace");
    expect((await simulateRule(renamed, "dockerfile")).notes).toContain("auto-replace");
  });

  it("notes a template in an option Renovate never compiles", async () => {
    const result = await simulatePackageRules({
      config: { packageRules: [{ replacementName: "x/{{packageName}}", replacementVersion: "2" }] },
      dep: npmDep,
    });
    expect(result.rules[0]?.notes).toEqual([
      expect.stringContaining("use `replacementNameTemplate` to compile it"),
    ]);
  });

  it("records an empty flatten step when a second-pass step follows it", async () => {
    const config = {
      minor: {},
      packageRules: [
        { matchDatasources: ["github-tags"], automerge: true },
        { matchManagers: ["npm"], overrideDatasource: "github-tags" },
      ],
    };
    const result = await simulatePackageRules({ config, dep: npmDep });
    expect(result.mergeSteps.map((s) => [s.kind, s.ruleIndex])).toEqual([
      ["rule", 1],
      ["flatten", undefined],
      ["rule", 0],
    ]);
    for (const [i, step] of result.mergeSteps.slice(0, -1).entries()) {
      expect(step.after).toEqual(result.mergeSteps[i + 1]?.before);
    }
    expect(result.rules[0]?.verdict).toBe("matched");
    expect(result.rules[0]?.notes.join(" ")).toContain("matched only in the second");
  });

  /**
   * Roadmap 044: a rule that matches but sets nothing still gets a step (the
   * honest answer to "what did THIS rule change?" is "nothing", and the step
   * count stays equal to the matched-rule count the verdict block reports),
   * while a simulation where nothing matched and nothing flattened has no
   * sequence to step through at all.
   */
  it("records a step for a matching rule that changed nothing, and none when nothing merged", async () => {
    const matchedNoop = await simulatePackageRules({
      config: { packageRules: [{ matchManagers: ["npm"] }] },
      dep: npmDep,
    });
    expect(matchedNoop.rules[0]?.verdict).toBe("matched");
    expect(matchedNoop.mergeSteps).toHaveLength(1);
    expect(matchedNoop.mergeSteps[0]?.merged).toEqual([]);
    expect(matchedNoop.mergeSteps[0]?.before).toEqual(matchedNoop.mergeSteps[0]?.after);

    const nothingMatched = await simulatePackageRules({
      config: { packageRules: [{ matchPackageNames: ["react"], automerge: true }] },
      dep: npmDep,
    });
    expect(nothingMatched.rules[0]?.verdict).toBe("no-match");
    expect(nothingMatched.mergeSteps).toEqual([]);
  });

  /**
   * Shimmed twin of the `group:`-preset block in the golden test. A rule left
   * shaped `{ packageRules: [inner], <options> }` — what `extends: ["group:…"]`
   * inside a rule resolves to before Renovate's own migration flattens it — is
   * treated by `applyPackageRules` as a matcher-less rule: it matches EVERY
   * dependency and contributes only its top-level options. The nested array is
   * appended to the rule list, so the second pass matches it on its own.
   */
  it("evaluates a rule's nested packageRules in the second pass only (oracle parity)", async () => {
    const config = {
      groupSlug: "pre-existing",
      packageRules: [
        {
          minimumGroupSize: 5,
          packageRules: [{ matchPackageNames: ["react"], groupName: "react monorepo" }],
        },
      ],
    };
    const simulated = await simulatePackageRules({ config, dep: npmDep });
    const oracle = await oracleUpdate(config, npmDep);
    expect(simulated.rawFinalConfig).toEqual(oracle);
    expect(simulated.rules[0]?.verdict).toBe("matched");
    expect(simulated.rules[0]?.clauses).toEqual([]);
    expect(simulated.finalDependencyConfig.minimumGroupSize).toBe(5);
    expect(simulated.finalDependencyConfig.groupName).toBeUndefined();
  });

  /**
   * Roadmap 062: renovate 44.7.4's fetch worker does `dep.packageName ??=
   * dep.depName` (`dist/workers/repository/process/fetch.js:21`, again at :37)
   * long before packageRules are applied. Without mirroring it, a descriptor
   * carrying only a depName made every `matchPackageNames` clause report
   * `no-input` — a fact about this simulator, not about Renovate.
   */
  describe("the two name fields are cross-defaulted, as a real lookup does", () => {
    const config = { packageRules: [{ matchPackageNames: ["lodash"], automerge: true }] };

    it("packageName defaults from depName, and the run says so", async () => {
      const result = await simulatePackageRules({
        config,
        dep: { ...npmDep, packageName: undefined, depName: "lodash" },
      });
      expect(result.rules[0]?.verdict).toBe("matched");
      expect(result.rules[0]?.clauses[0]?.inputValues).toEqual({ packageName: "lodash" });
      expect(result.notes).toContainEqual(
        expect.stringContaining('packageName defaulted from depName ("lodash")'),
      );
    });

    it("depName still defaults from packageName, and now says so too", async () => {
      const result = await simulatePackageRules({ config, dep: npmDep });
      expect(result.rules[0]?.verdict).toBe("matched");
      expect(result.notes).toContainEqual(
        expect.stringContaining('depName defaulted from packageName ("lodash")'),
      );
    });

    /** A key that is not a descriptor field at all: no matcher reads it, so
     *  without the note the answer reads as a verdict about a field it never
     *  carried. The CLI's `--dep`/`--dep-file`/`--deps-file` are the only
     *  inputs that can produce one. */
    it("a key no matcher reads is named in the notes, and still echoed", async () => {
      const result = await simulatePackageRules({
        config,
        dep: { ...npmDep, currentValue2: "17.0.0" } as typeof npmDep,
      });
      expect(result.notes).toContainEqual(
        expect.stringContaining("1 key ignored (`currentValue2`)"),
      );
      expect(result.rawFinalConfig.currentValue2).toBe("17.0.0");
    });

    /** `key in DESCRIPTOR_KEY_SET` walked the prototype chain, so a key named
     *  after an Object member passed as a descriptor field. */
    it("a key named after an Object.prototype member is unknown too", async () => {
      const result = await simulatePackageRules({
        config,
        dep: { ...npmDep, toString: "oops" } as unknown as typeof npmDep,
      });
      expect(result.notes).toContainEqual(expect.stringContaining("1 key ignored (`toString`)"));
    });

    it("neither field is overwritten when both are given", async () => {
      const result = await simulatePackageRules({
        config,
        dep: { ...npmDep, packageName: "lodash", depName: "lodash-es" },
      });
      expect(result.notes.join(" ")).not.toContain("defaulted from");
      expect(result.rawFinalConfig.depName).toBe("lodash-es");
      expect(result.rawFinalConfig.packageName).toBe("lodash");
    });
  });
});

describe("Renovate's evaluation order (oracle parity)", () => {
  it.each(SIMULATE_CASES)("$name", async ({ config, dep, expected }) => {
    const simulated = await simulatePackageRules({ config, dep });
    const raw = simulated.rawFinalConfig;
    expect(raw).toEqual(await oracleUpdate(config, dep));
    for (const [key, value] of Object.entries(expected)) {
      expect({ [key]: raw[key] }).toEqual({ [key]: value });
    }
  });
});

describe("branch names", () => {
  it.each(BRANCH_CASES)("$name", async ({ config: authored, dep, branchName, groupName }) => {
    const config = { ...mergeChildConfig(getDefaultConfig(), authored) };
    const { branch } = await simulatePackageRules({ config, dep });
    expect(branch).toMatchObject({ branchName, ...(groupName ? { groupName } : {}), missing: [] });
  });
});
