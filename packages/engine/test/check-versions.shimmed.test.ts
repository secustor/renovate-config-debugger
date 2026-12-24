/** The version check in the module graph `rcd` runs in, and what it says about itself. */
import { describe, expect, it } from "vitest";
import { checkVersions } from "../src/check-versions";
import type { DependencyDescriptor } from "../src/index";
import { getDefaultConfig } from "../src/renovate-adapter";
import { lookupConfig, summarize, VERSION_CASES } from "./check-versions-cases";

const BARE: DependencyDescriptor = { depName: "a", datasource: "npm", currentValue: "1.0.0" };
const NPM: DependencyDescriptor = { ...BARE, manager: "npm" };

function check(
  config: Record<string, unknown>,
  dep: DependencyDescriptor,
  ...candidates: string[]
) {
  return checkVersions({ config: { ...getDefaultConfig(), ...config }, dep, candidates });
}

describe("checkVersions (shimmed)", () => {
  it.each(VERSION_CASES)("$name", async (testCase) => {
    const { dep, candidates, expected } = testCase;
    const result = await checkVersions({ config: lookupConfig(testCase), dep, candidates });
    expect(summarize(result)).toEqual(expected);
  });

  it.each([
    [{}, { ...BARE, versioning: "semver" }, "semver: the dependency"],
    [{}, BARE, "npm: the datasource's default"],
    [{}, { ...BARE, datasource: "github-tags" }, "semver-coerced: Renovate's fallback"],
    [{ packageRules: [{ versioning: "loose" }] }, BARE, "loose: a packageRule"],
  ])("says where the versioning comes from: %j %j", async (config, dep, expected) => {
    const { versioning, versioningSource } = await check(config, dep, "1.1.0");
    expect(`${versioning}: ${versioningSource}`).toBe(expected);
  });

  it("names the options that come too late", async () => {
    const { notes } = await check(
      {
        major: { rangeStrategy: "pin", enabled: false },
        packageRules: [{ matchUpdateTypes: ["major"], allowedVersions: "<2" }],
      },
      NPM,
      "2.0.0",
    );
    expect(notes).toEqual([
      expect.stringContaining('`allowedVersions: "<2"` is set for major updates only'),
      expect.stringContaining('`rangeStrategy: "pin"` is set for major updates only'),
      expect.stringContaining("disables major updates"),
    ]);
  });

  it("names the settings it does not model", async () => {
    const { notes } = await check(
      {
        constraintsFiltering: "strict",
        followTag: "next",
        ignoreDeps: ["a"],
        minimumReleaseAge: "3 days",
        packageRules: [{ matchConfidence: ["high"], allowedVersions: "<1" }],
      },
      NPM,
      "1.1.0",
    );
    const text = notes.join("\n");
    for (const part of [
      "matchConfidence",
      "ignoreDeps",
      'followTag is "next"',
      "constraintsFiltering is strict",
      'minimumReleaseAge is "3 days" for minor',
    ]) {
      expect(text).toContain(part);
    }
  });

  it("says when Renovate reads allowedVersions as a semver range", async () => {
    const { notes, candidates } = await check(
      { allowedVersions: "~2.1 || ~2.3" },
      { depName: "a", manager: "dockerfile", datasource: "docker", currentValue: "2.1.0" },
      "2.2.0",
      "2.3.0",
    );
    expect(candidates.map(({ outcome }) => outcome)).toEqual(["dropped", "update"]);
    expect(notes.join("\n")).toContain("not valid for the docker versioning");
  });

  it("reports a new value that the versioning could not compute", async () => {
    const { candidates } = await check(
      { rangeStrategy: "widen" },
      { manager: "terraform", datasource: "terraform-provider", currentValue: "~> 4.69" },
      "4.70.0",
      "5.3.0",
    );
    expect(candidates[1]?.newValueError).toBe("invalid npm constraint");
    expect(candidates[1]?.reason).toContain("Renovate then keeps currentValue");
  });

  it("warns about a widened range that lost the version in use", async () => {
    const { candidates } = await check(
      { rangeStrategy: "widen" },
      { manager: "maven", datasource: "maven", currentValue: "[1.0,2.0]" },
      "1.5",
      "2.3.4",
    );
    expect(candidates[1]?.warnings).toEqual([expect.stringContaining("no longer includes 1.5")]);
  });

  it.each([
    [{ ...NPM, currentValue: "main" }, {}, "invalid-value"],
    [{ ...NPM, currentValue: undefined }, {}, "no currentValue"],
    [{ ...NPM, currentValue: "^1.0.0" }, {}, "Set currentVersion"],
    [NPM, { updatePinnedDependencies: false }, "is-pinned"],
    [{ ...NPM, versioning: "conda" }, {}, "cannot check conda"],
    [{ ...NPM, versioning: "regex:(" }, {}, "the lookup fails"],
  ])("stops for %j %j", async (dep, config, reason) => {
    const result = await check(config, dep, "2.0.0");
    expect(result.stopped).toContain(reason);
    expect(result.candidates).toEqual([]);
  });

  it("says that ignoreDeprecated for one update type comes too late", async () => {
    const { notes } = await check({ major: { ignoreDeprecated: false } }, NPM, "2.0.0");
    expect(notes).toEqual([
      expect.stringContaining("`ignoreDeprecated: false` is set for major updates only"),
    ]);
  });

  it("says which candidate it took as the current version of a range", async () => {
    const { notes } = await check({}, { ...NPM, currentValue: "^1.0.0" }, "1.2.0", "2.0.0");
    expect(notes).toEqual([expect.stringContaining("takes 1.2.0 as the current one")]);
  });

  it("resolves a range from the currentVersion the caller names", async () => {
    const dep = { ...NPM, currentValue: "^1.0.0", currentVersion: "1.0.0" };
    const result = await check({}, dep, "2.0.0");
    expect(result.currentVersion).toBe("1.0.0");
    expect(summarize(result)).toEqual(["update ^2.0.0"]);
  });
});
