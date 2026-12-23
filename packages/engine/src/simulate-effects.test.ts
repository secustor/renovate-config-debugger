import { describe, expect, it } from "vitest";
import { effectiveRangeStrategy, effectNotes, notModelledNote } from "./simulate-effects";
import type { MergeStep } from "./simulate-package-rules";

/** A rule step that wrote `keys`. */
function wrote(...keys: string[]): MergeStep[] {
  return [{ kind: "rule", before: {}, after: {}, merged: keys.map((key) => ({ key })) }];
}

describe("effectiveRangeStrategy", () => {
  it("names the fields the manager reads and the dependency lacks", () => {
    const config = { rangeStrategy: "auto" };
    expect(effectiveRangeStrategy(config, { manager: "npm" }, [])).toEqual({
      configured: "auto",
      effective: "update-lockfile",
      note: expect.stringContaining("npm also reads currentValue and depType"),
    });
    const dep = { manager: "npm", currentValue: "^1.0.0", depType: "dependencies" };
    expect(effectiveRangeStrategy(config, dep, [])?.note).toBeUndefined();
    expect(effectiveRangeStrategy(config, { manager: "pep621" }, [])).toEqual({
      configured: "auto",
      effective: "replace",
    });
  });

  it("reads the manager's own block unless a rule set the option", () => {
    const config = { rangeStrategy: "auto", nuget: { rangeStrategy: "bump" } };
    const dep = { manager: "nuget" };
    expect(effectiveRangeStrategy(config, dep, [])?.effective).toBe("bump");
    expect(effectiveRangeStrategy(config, dep, wrote("rangeStrategy"))?.effective).toBe("replace");
  });

  it("says nothing without a built-in manager", () => {
    const config = { rangeStrategy: "auto" };
    expect(effectiveRangeStrategy(config, {}, [])).toBeUndefined();
    expect(effectiveRangeStrategy(config, { manager: "regex" }, [])).toBeUndefined();
  });
});

describe("effectNotes", () => {
  it("states that bumpVersion does nothing only for managers that lack it", () => {
    const config = { bumpVersion: "patch" };
    expect(effectNotes(config, { manager: "bun" }, [])).toEqual([
      "`bumpVersion` has no effect for bun; use `bumpVersions`",
    ]);
    expect(effectNotes(config, { manager: "cargo" }, wrote("bumpVersion"))).toEqual([]);
  });

  it("only cites the docs for another option that does not list the manager", () => {
    const config = { goGetDirs: ["./..."] };
    expect(effectNotes(config, { manager: "npm" }, wrote("goGetDirs"))).toEqual([
      "Renovate's docs do not list npm for `goGetDirs`",
    ]);
    expect(effectNotes(config, { manager: "npm" }, [])).toEqual([]);
  });

  it("names the options that act in a stage the simulator does not run", () => {
    expect(effectNotes({}, {}, wrote("sourceDirectory", "labels"))).toEqual([
      notModelledNote(["sourceDirectory"]),
    ]);
    expect(notModelledNote(["labels"])).toBeUndefined();
  });
});
