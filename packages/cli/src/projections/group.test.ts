import { describe, expect, test } from "vitest";
import type { MissingInputSummary, SimulatedBranch } from "@renovate-config-debugger/engine";
import {
  blindTallyNote,
  groupTally,
  groupTallyLines,
  inputGaps,
  type SimulatedUpdate,
} from "./group";

/**
 * Roadmap 074. Pure — no pipeline run: the tally is arithmetic over the
 * per-dependency configs the simulations already produced.
 */

function update(
  depName: string,
  updateType: string,
  config: { groupName?: string; [option: string]: unknown },
  branch: Partial<SimulatedBranch> = {},
): SimulatedUpdate {
  const { groupName } = config;
  const prefix = updateType === "major" ? "major-" : "";
  return {
    dep: { depName, updateType },
    sim: {
      finalDependencyConfig: config,
      branch: {
        branchName: `renovate/${groupName ? `${prefix}${groupName}` : depName}`,
        ...(groupName ? { groupName, groupSlug: `${prefix}${groupName}` } : {}),
        missing: [],
        ...branch,
      },
    },
  };
}

/** A pending and a released update of one group. */
const pair = (gate: number) =>
  groupTally([
    update("ruby", "minor", { groupName: "ruby", minimumGroupSize: gate }, { pending: true }),
    update("ruby-version", "minor", { groupName: "ruby", minimumGroupSize: gate }),
  ]);

describe("groupTally", () => {
  test("members below the gate would WAIT, and the verdict says the arithmetic", () => {
    const tally = groupTally([
      update("react", "minor", { groupName: "react monorepo", minimumGroupSize: 3 }),
      update("react-dom", "minor", { groupName: "react monorepo", minimumGroupSize: 3 }),
      update("lodash", "patch", {}),
    ]);
    expect(tally.updates).toBe(3);
    expect(tally.groups).toHaveLength(1);
    expect(tally.groups[0]).toMatchObject({
      groupName: "react monorepo",
      size: 2,
      minimumGroupSize: 3,
      wouldForm: false,
    });
    expect(tally.groups[0]?.verdict).toBe(
      '"react monorepo" would WAIT: 2 updates of the 3 its minimumGroupSize requires.',
    );
    expect(tally.ungrouped).toEqual([
      { depName: "lodash", updateType: "patch", branchName: "renovate/lodash" },
    ]);
  });

  test("a group at its gate forms, and one without a gate says so", () => {
    const tally = groupTally([
      update("react", "minor", { groupName: "react monorepo", minimumGroupSize: 2 }),
      update("react-dom", "minor", { groupName: "react monorepo", minimumGroupSize: 2 }),
      update("chalk", "patch", { groupName: "cosmetics" }),
    ]);
    expect(tally.groups[0]).toMatchObject({ size: 2, minimumGroupSize: 2, wouldForm: true });
    expect(tally.groups[0]?.verdict).toContain("meets its minimumGroupSize: 2 of 2");
    expect(tally.groups[1]).toMatchObject({
      groupName: "cosmetics",
      minimumGroupSize: 1,
      wouldForm: true,
    });
    expect(tally.groups[1]?.verdict).toContain("no minimumGroupSize gate");
  });

  /** Rule-scoped `minimumGroupSize` can hand members of ONE group different
   *  values; inside Renovate the effective gate is then ordering-dependent, so
   *  the tally takes the conservative one and names the spread. */
  test("members that disagree on the gate are tallied against the largest, and named", () => {
    const tally = groupTally([
      update("a", "minor", { groupName: "g", minimumGroupSize: 5 }),
      update("b", "minor", { groupName: "g", minimumGroupSize: 2 }),
    ]);
    expect(tally.groups[0]).toMatchObject({
      minimumGroupSize: 5,
      minimumGroupSizeValues: [2, 5],
      wouldForm: false,
    });
    expect(tally.notes.join(" ")).toContain("different minimumGroupSize values (2, 5)");
  });

  test("the scope caveat is on every answer — the tally is over the supplied list", () => {
    const tally = groupTally([
      update("a", "minor", { groupName: "g" }),
      update("b", "minor", { groupName: "g" }),
    ]);
    expect(tally.notes.join(" ")).toContain("updates YOU supplied");
    expect(tally.notes.join(" ")).toContain("each branch is one PR");
  });

  test("one groupName over several branches leads the verdict", () => {
    const tally = groupTally([
      update("a", "minor", { groupName: "all", minimumGroupSize: 2 }),
      update("b", "major", { groupName: "all", minimumGroupSize: 2 }),
      update(
        "c",
        "replacement",
        { groupName: "all" },
        {
          branchName: "renovate/c-replacement",
          groupName: undefined,
          groupSlug: undefined,
          ignoredGroupName: "all",
        },
      ),
    ]);
    expect(tally.verdict).toBe(
      '"all" gives 3 branches, so 3 PRs, not one: `renovate/all`, `renovate/major-all`, ' +
        "`renovate/c-replacement`. Why: major updates get their own branch (separateMajorMinor); " +
        "groupName is ignored for a replacement. 2 groups over 3 simulated updates (1 update ungrouped).",
    );
    expect(tally.groups.map(({ size, wouldForm }) => [size, wouldForm])).toEqual([
      [1, false],
      [1, false],
    ]);
  });

  test("updates that share a branch without a groupName are one PR", () => {
    const branch = { branchName: "renovate/react-19.x" };
    const tally = groupTally([
      update("react", "minor", {}, branch),
      update("react", "minor", {}, branch),
    ]);
    expect(tally.ungrouped).toEqual([]);
    expect(tally.groups[0]?.verdict).toContain("`renovate/react-19.x` forms from 2 updates");
  });

  test("a pending update is left out of the branch and the count", () => {
    expect(pair(1).groups[0]).toMatchObject({
      size: 1,
      wouldForm: true,
      members: [{ depName: "ruby-version", updateType: "minor" }],
      pending: [{ depName: "ruby", updateType: "minor" }],
      verdict:
        '"ruby" would open with ruby-version only; ruby is pending under minimumReleaseAge. ' +
        "Set minimumGroupSize: 2 to wait.",
    });
    expect(pair(2).groups[0]).toMatchObject({
      wouldForm: false,
      verdict: '"ruby" would WAIT: 1 of 2; ruby is pending under minimumReleaseAge.',
    });
    expect(pair(2).notes.join(" ")).toContain("internalChecksFilter: strict");
    expect(groupTallyLines(pair(2)).join("\n")).toContain("ruby (minor), pending");
  });

  test("a branch where every update is pending is not created", () => {
    const tally = groupTally([
      update("a", "minor", { groupName: "g" }, { pending: true }),
      update("b", "minor", { groupName: "g" }, { pending: true }),
      update("c", "minor", {}, { pending: true }),
    ]);
    expect(tally.groups[0]).toMatchObject({ size: 2, wouldForm: false });
    expect(tally.groups[0]?.verdict).toContain("is PENDING: a, b are pending");
    expect(tally.ungrouped[0]?.pending).toBe(true);
    const lines = groupTallyLines(tally).join("\n");
    expect(lines.match(/a \(minor\)/g)).toHaveLength(1);
  });

  test("a disabled update counts nowhere", () => {
    const off = { dep: { depName: "off" }, sim: { finalDependencyConfig: { groupName: "g" } } };
    const tally = groupTally([off, update("a", "minor", { groupName: "g", minimumGroupSize: 2 })]);
    expect(tally.notRaised).toEqual([{ depName: "off" }]);
    expect(tally.groups[0]).toMatchObject({ size: 1, wouldForm: false });
    expect(tally.verdict).toContain("(1 update not raised)");
  });

  test("names an ungrouped update that minimumGroupSize holds, and an unset version", () => {
    const tally = groupTally([
      update("a", "minor", { minimumGroupSize: 3 }, { missing: ["newMajor"] }),
      update("b", "minor", {}),
    ]);
    expect(tally.ungrouped[0]).toMatchObject({ minimumGroupSize: 3 });
    expect(tally.notes.join(" ")).toContain(
      "a: alone in its branch, but its minimumGroupSize is 3",
    );
    expect(tally.notes.join(" ")).toContain("a: its branch name reads newMajor");
  });

  test("pretty lines carry the headline, the members and the caveats", () => {
    const lines = groupTallyLines(
      groupTally([
        update("react", "minor", { groupName: "react monorepo", minimumGroupSize: 3 }),
        update("react-dom", "minor", { groupName: "react monorepo", minimumGroupSize: 3 }),
        update("lodash", "patch", {}),
      ]),
    );
    const text = lines.join("\n");
    expect(lines[0]).toBe("1 group over 3 simulated updates (1 update ungrouped).");
    expect(text).toContain('"react monorepo" would WAIT');
    expect(text).toContain("react-dom (minor)");
    expect(text).toContain("Ungrouped — each update gets its own PR:");
    expect(text).toContain("lodash (patch) → renovate/lodash");
    expect(text).toContain("branch renovate/react monorepo");
    expect(text).toContain("updates YOU supplied");
  });
});

/**
 * Replay-04: the gap notes now name the unset FIELDS, and a tally that formed
 * no groups over gap-ridden updates says it may be blind — both shared here so
 * the CLI and simulate_group cannot phrase the correction differently.
 */
const summary = (rules: number, fieldLists: string[]): MissingInputSummary => ({
  rules,
  groups: fieldLists.map((fieldList) => ({
    fields: fieldList.split(" or "),
    fieldList,
    selectors: ["matchSourceUrls"],
    rules,
    sampleRuleIndexes: [1],
  })),
});

describe("inputGaps / blindTallyNote", () => {
  test("a gap note names the update, the count and the fields", () => {
    const gaps = inputGaps(
      [
        { dep: { depName: "react" }, sim: { missingInputs: summary(2, ["sourceUrl"]) } },
        { dep: { depName: "lodash" }, sim: { missingInputs: summary(0, []) } },
      ],
      "cli",
    );
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toContain("react: 2 rules could not match");
    expect(gaps[0]).toContain("leaves sourceUrl unset");
    expect(gaps[0]).toContain("`rcd simulate`");
  });

  test("the MCP spelling names the tool, not the flag", () => {
    const gaps = inputGaps(
      [{ dep: {}, sim: { missingInputs: summary(1, ["packageFile or lockFiles"]) } }],
      "mcp",
    );
    expect(gaps[0]).toContain("update 1: 1 rule could not match");
    expect(gaps[0]).toContain("leaves packageFile or lockFiles unset");
    expect(gaps[0]).toContain("simulate that update");
    expect(gaps[0]).not.toContain("rcd");
  });

  test("blind only when NO group formed and gaps exist", () => {
    const empty = groupTally([update("left-pad", "minor", {})]);
    expect(blindTallyNote(empty, 1)).toContain("may be blind, not empty");
    expect(blindTallyNote(empty, 0)).toBeUndefined();
    const formed = groupTally([update("react", "minor", { groupName: "g" })]);
    expect(blindTallyNote(formed, 1)).toBeUndefined();
  });

  test("pretty output carries the correction under the headline", () => {
    const tally = groupTally([update("left-pad", "minor", {})]);
    const gaps = inputGaps(
      [{ dep: { depName: "left-pad" }, sim: { missingInputs: summary(3, ["sourceUrl"]) } }],
      "cli",
    );
    const lines = groupTallyLines(tally, gaps);
    expect(lines[0]).toBe("0 groups over 1 simulated update (1 update ungrouped).");
    expect(lines[2]).toContain("may be blind, not empty");
  });
});
