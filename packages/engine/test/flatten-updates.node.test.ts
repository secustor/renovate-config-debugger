/** Checks the simulator, and the oracle the other suites use, against
 *  Renovate's whole `flattenUpdates` with its default config in place. */
import {
  flattenUpdates,
  sanitizeDepName,
} from "renovate/dist/workers/repository/updates/flatten.js";
import { getConfig } from "renovate/dist/config/defaults.js";
import { mergeChildConfig } from "renovate/dist/config/utils.js";
import { describe, expect, it } from "vitest";
import type { DependencyDescriptor } from "../src/index";
import { simulatePackageRules } from "../src/index";
import { must, oracleUpdate } from "./helpers";
import { sanitizeDepName as ourSanitizeDepName } from "../src/simulate-branch";
import { BRANCH_CASES } from "./branch-cases";
import { SIMULATE_CASES } from "./simulate-cases";

function withDefaults(config: Record<string, unknown>): Record<string, unknown> {
  return { ...mergeChildConfig(getConfig(), config) };
}

/** `flattenUpdates` ends with a `filterConfig` that drops these. */
const FILTERED_OUT = new Set(["enabled", "description"]);

/** `flattenUpdates` for one update of one dependency; undefined when it filtered the update out. */
async function flattenOne(
  config: Record<string, unknown>,
  dep: DependencyDescriptor,
): Promise<Record<string, unknown> | undefined> {
  // `auto` would read the repository's git history.
  const run = { ...config, semanticCommits: "disabled" };
  const { manager, updateType, newValue, newMajor, newMinor, packageFile, ...rest } = dep;
  const isMaintenance = updateType === "lockFileMaintenance";
  const file = {
    packageFile: packageFile ?? "package.json",
    lockFiles: ["package-lock.json"],
    deps: isMaintenance
      ? []
      : [
          {
            ...rest,
            depName: dep.packageName,
            updates: [{ updateType, newValue, newMajor, newMinor }],
          },
        ],
  };
  const updates = await flattenUpdates(run, { [must(manager, "a manager")]: [file] });
  return updates.find((update) => update.updateType === updateType);
}

describe("Renovate's flattenUpdates (golden)", () => {
  it.each(SIMULATE_CASES)("$name", async ({ config: authored, dep, expected }) => {
    const config = withDefaults(authored);
    const update = await flattenOne(config, dep);
    const oracle = await oracleUpdate(config, dep);
    const simulated = await simulatePackageRules({ config, dep });
    const { enabled, skipReason } = simulated.finalDependencyConfig;
    expect(update === undefined).toBe(enabled === false || skipReason !== undefined);
    const keys = update ? Object.keys(expected).filter((name) => !FILTERED_OUT.has(name)) : [];
    const pick = (from: Record<string, unknown> | undefined) =>
      keys.map((key) => [key, from?.[key]]);
    expect(pick(update)).toEqual(pick(expected));
    expect(pick(oracle)).toEqual(pick(expected));
  });

  it.each(BRANCH_CASES)(
    "branch name: $name",
    async ({ config: authored, dep, branchName, groupName }) => {
      const config = withDefaults(authored);
      const update = await flattenOne(config, dep);
      const { branch } = await simulatePackageRules({ config, dep });
      expect(branch?.branchName).toBe(update?.branchName);
      expect(branch).toMatchObject({
        branchName,
        ...(groupName ? { groupName } : {}),
        missing: [],
      });
      // Upstream leaves the ignored name on a replacement; ours moves it.
      const upstreamName = update?.groupName ?? undefined;
      expect(branch?.groupName ?? branch?.ignoredGroupName).toBe(upstreamName);
    },
  );

  it.each(["@types/node", "@Scope/a b", "a//b:c", "${env}/x-{y}", "https://u:p@host/x"])(
    "sanitizeDepName: %s",
    (name) => {
      expect(ourSanitizeDepName(name)).toBe(sanitizeDepName(name));
    },
  );

  it("never creates lock file maintenance that only a rule enables", async () => {
    const dep: DependencyDescriptor = { manager: "npm", updateType: "lockFileMaintenance" };
    const config = withDefaults({
      packageRules: [{ matchUpdateTypes: ["lockFileMaintenance"], enabled: true }],
    });
    expect(await flattenOne(config, dep)).toBeUndefined();
    const simulated = await simulatePackageRules({ config, dep });
    expect(simulated.finalDependencyConfig.enabled).toBe(false);
    expect(simulated.notes.join(" ")).toContain("Renovate never creates this update");
  });
});
