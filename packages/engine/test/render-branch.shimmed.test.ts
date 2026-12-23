/** The texts in the module graph `rcd` runs in, and what they say about their gaps. */
import { describe, expect, it } from "vitest";
import type { DependencyDescriptor } from "../src/index";
import { resolveReplacement } from "../src/render-branch";
import { RENDER_CASES, renderCase, renderConfig } from "./render-branch-cases";

const DEP: DependencyDescriptor = {
  depName: "react",
  manager: "npm",
  datasource: "npm",
  depType: "dependencies",
  currentValue: "^17.0.0",
  newValue: "^17.1.0",
  updateType: "minor",
};

async function rendered(config: Record<string, unknown>, ...deps: DependencyDescriptor[]) {
  const outcome = await renderCase(renderConfig({ config }), deps);
  if ("notRendered" in outcome) {
    throw new Error(outcome.notRendered);
  }
  return outcome;
}

const ask = (rule: Record<string, unknown>, dep: DependencyDescriptor = DEP) =>
  resolveReplacement({ config: renderConfig({ config: { packageRules: [rule] } }), dep });

describe("renderBranch (shimmed)", () => {
  it.each(RENDER_CASES)("$name", async ({ config = {}, deps, expected }) => {
    const { titles, missing } = await rendered(config, ...deps);
    const [commitMessage, prTitle = commitMessage] = expected;
    expect(titles).toEqual([expect.objectContaining({ commitMessage, prTitle })]);
    expect(missing).toEqual([]);
  });

  it("gives both forms when semanticCommits is auto, whatever a rule says", async () => {
    const { titles, notes } = await rendered(
      { semanticCommits: "auto", packageRules: [{ semanticCommits: "enabled" }] },
      DEP,
    );
    expect(titles.map(({ semanticCommits, prTitle }) => `${semanticCommits}: ${prTitle}`)).toEqual([
      "disabled: Update dependency react to ^17.1.0",
      "enabled: chore(deps): update dependency react to ^17.1.0",
    ]);
    expect(notes[0]).toContain("ignores the value a packageRule sets");
  });

  it("shows what only the lookup knows as a placeholder", async () => {
    const { titles, missing } = await rendered(
      {
        semanticCommits: "enabled",
        commitMessageExtra: "to {{prettyNewVersion}}{{#if sourceUrl}} with notes{{/if}}",
      },
      DEP,
    );
    expect(titles[0]?.prTitle).toBe(
      "chore(deps): update dependency react to v{newVersion} with notes",
    );
    expect(missing).toEqual(["newVersion", "sourceUrl"]);
  });

  it("names a variable that does not exist", async () => {
    const { titles, notes } = await rendered(
      { commitMessageExtra: "from {{prettyCurrentVersion}} on {{env.HOST}}" },
      DEP,
    );
    expect(titles[0]?.prTitle).toBe("Update dependency react from on");
    expect(notes.join("\n")).toContain("read `prettyCurrentVersion`, which Renovate does not");
    expect(notes.join("\n")).toContain("reads `env`");
  });

  it("does not take a short tag for the version", async () => {
    const { titles } = await rendered(
      {},
      {
        depName: "actions/checkout",
        manager: "github-actions",
        datasource: "github-tags",
        depType: "action",
        currentValue: "v4.1",
        newValue: "v4.2",
        updateType: "minor",
      },
    );
    expect(titles[0]?.prTitle).toBe("Update dependency actions/checkout to v{newVersion}");
  });

  it("keeps the versions of a group apart, also when they are unknown", async () => {
    const { titles, prTable, missing } = await rendered({ groupName: "UI" }, DEP, {
      ...DEP,
      depName: "vue",
      currentValue: "^3.0.0",
      newValue: "^3.1.0",
    });
    expect(titles[0]?.prTitle).toBe("Update UI");
    expect(prTable.split("\n")).toHaveLength(4);
    expect(missing).toEqual([]);
  });

  it.each([
    [{}, { depName: "react", currentValue: "17.0.0" }, "updateType is unknown"],
    [{}, { ...DEP, newValue: undefined }, "react: set newValue"],
    [{}, { ...DEP, updateType: "replacement" }, "no option configures a replacement"],
    [{}, { ...DEP, versioning: "conda" }, "no conda versioning"],
    [{ commitMessage: "{{#if x}}" }, DEP, "would throw here"],
  ])("does not guess: %j %j", async (config, dep, reason) => {
    const outcome = await renderCase(renderConfig({ config }), [dep]);
    expect(outcome).toEqual({ notRendered: expect.stringContaining(reason) });
  });

  it("says why there is no replacement", async () => {
    expect(await ask({})).toBeUndefined();
    expect(await ask({ matchUpdateTypes: ["replacement"], replacementName: "b" })).toBeUndefined();
    expect(await ask({ replacementName: "react" })).toEqual({
      skipped: expect.stringContaining("already has this name"),
    });
    expect(
      await ask(
        { replacementName: "b", replacementVersion: "1" },
        { depName: "a", manager: "cargo", datasource: "crate", currentValue: "0.9.0" },
      ),
    ).toEqual({ error: "Invalid Version: 1" });
  });
});
