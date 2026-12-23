import { runPipeline } from "@renovate-config-debugger/engine";
import { expect, test } from "vitest";
import { askVersionGaps, parseTargetVersion } from "./version-gaps";

async function gapsOf(
  config: Record<string, unknown>,
  version: string,
  layers: { globalConfig?: Record<string, unknown> } = {},
) {
  const input = { fileName: "renovate.json", content: JSON.stringify(config), ...layers };
  const { gaps } = await askVersionGaps(await runPipeline(input), input, version);
  // Without the explanation: "preset `x` (your config)".
  return gaps?.map((gap) => gap.split(" does not exist")[0]) ?? null;
}

test("guavaVariants is absent in 44.186.3 and present in 45.0.0", async () => {
  const config = { extends: ["workarounds:guavaVariants"] };
  expect(await gapsOf(config, "44.186.3")).toEqual([
    "preset `workarounds:guavaVariants` (your config)",
  ]);
  expect(await gapsOf(config, "45.0.0")).toEqual([]);
});

test("reads options, values and managers at any depth, but not the user's own keys", async () => {
  const config = {
    enabledManagers: ["cargo", "elm"],
    // `title` is an option since 44.232.0, and here a name the user chose.
    registryAliases: { title: "example.com" },
    packageRules: [
      {
        matchPackageNames: ["a"],
        matchUpdateTypes: ["lockfileUpdate"],
        minimumReleaseAgeBuffer: "1 day",
      },
    ],
  };
  expect(await gapsOf(config, "44.90.0")).toEqual([
    "option `minimumReleaseAgeBuffer` (your config)",
    "value `lockfileUpdate` of `matchUpdateTypes` (your config)",
    "manager `elm` (your config)",
  ]);
});

test("an option renamed before the target version is no gap: that version migrates it", async () => {
  const config = { dependencyDashboardTitle: "Updates" };
  expect(await gapsOf(config, "44.100.0")).toEqual([]);
  expect(await gapsOf(config, "45.0.0")).toEqual([]);
});

test("reads the global layer", async () => {
  const globalConfig = { inheritConfigTrusted: true };
  expect(await gapsOf({}, "44.0.0", { globalConfig })).toEqual([
    "option `inheritConfigTrusted` (globalConfig)",
  ]);
});

test("says so when the version is outside the table, or not a version", async () => {
  expect(await gapsOf({ extends: ["workarounds:guavaVariants"] }, "42.0.0")).toBeNull();
  expect(await gapsOf({}, "999.0.0")).toBeNull();
  expect(() => parseTargetVersion("44")).toThrow("major.minor.patch");
});
