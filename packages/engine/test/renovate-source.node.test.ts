/** A reader of Renovate's source that meets another shape must fail, not return a shorter list. */
import type * as Fs from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

let edit = (source: string): string => source;

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return { ...fs, readFileSync: (path: string) => edit(fs.readFileSync(path, "utf8")) };
});

const NEEDS_UPDATE = "scripts/renovate-source.ts needs an update";

beforeEach(() => {
  vi.resetModules();
});

it.each([
  ["managerScopedOptions", "= managerConfig.minimumReleaseAgePackageManager;", "= other();"],
  ["updateTypeBlocks", '"lockFileMaintenance",', "LOCK_FILE_MAINTENANCE,"],
  ["lookupConfigReads", '"source-url"', '"source"'],
  ["replacementOptions", "function isReplacementRulesConfigured(", "function configured("],
  ["localPresetPlatforms", "return null;", "return none();"],
  ["npmLockFiles", 'yarnLock: "yarn.lock"', "yarnLock: YARN_LOCK"],
  ["pep621LockFiles", /lockfileName = "|getSiblingFileName\(/g, "changed("],
  ["registryFiles", '"NuGet.config",', "NUGET_CONFIG,"],
] as const)("%s fails when the source changed", async (reader, from, to) => {
  edit = (source) => source.replaceAll(from, to);
  const source = await import("../scripts/renovate-source");
  expect(() => source[reader]()).toThrow(NEEDS_UPDATE);
});
