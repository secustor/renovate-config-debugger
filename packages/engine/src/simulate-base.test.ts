import { describe, expect, it } from "vitest";
import { getDefaultConfig, mergeChildConfig } from "./renovate-adapter";
import { baseConfig } from "./simulate-base";
import { simulatePackageRules } from "./simulate-package-rules";

function withDefaults(config: Record<string, unknown>): Record<string, unknown> {
  return { ...mergeChildConfig(getDefaultConfig(), config) };
}

function versioning(dep: Record<string, unknown>): unknown {
  return baseConfig({}, dep).config.versioning;
}

describe("baseConfig", () => {
  it("tells the user's own manager settings from Renovate's defaults", () => {
    const config = withDefaults({ nuget: { automerge: true } });
    const { layers, notes, config: base } = baseConfig(config, { manager: "nuget" });
    expect(layers).toMatchObject([{ source: "manager", name: "nuget", authored: ["automerge"] }]);
    expect(layers[0]?.merged.map(({ key }) => key)).toEqual(
      expect.arrayContaining(["automerge", "rangeStrategy"]),
    );
    expect(notes.join(" ")).toContain("your block set `automerge`");
    expect(notes.join(" ")).toContain(
      "packageRules [0] comes from the `nuget` block of Renovate's",
    );
    expect(base).toMatchObject({ automerge: true, rangeStrategy: "bump", categories: ["dotnet"] });
    expect(base).not.toHaveProperty("nuget");
    expect(base).not.toHaveProperty("npm");
  });

  it("says nothing when only Renovate's defaults apply", () => {
    const { notes, layers } = baseConfig(withDefaults({}), { manager: "npm", datasource: "npm" });
    expect(notes).toEqual([]);
    expect(layers.flatMap((layer) => layer.authored)).toEqual([]);
  });

  it("fills in the datasource's versioning unless something set one", () => {
    expect(versioning({ datasource: "docker" })).toBe("docker");
    expect(versioning({ datasource: "docker", versioning: "loose" })).toBe("loose");
    expect(versioning({ datasource: "custom.mine" })).toBe("semver-coerced");
    expect(versioning({ manager: "npm", updateType: "lockFileMaintenance" })).toBeUndefined();
  });

  it("puts `force` on top of the manager block and the dependency", () => {
    const config = { force: { automerge: false }, npm: { automerge: true } };
    expect(baseConfig(config, { manager: "npm" }).config.automerge).toBe(false);
  });
});

describe("simulatePackageRules with a manager block", () => {
  it("does not let a rule enable a manager that is off", async () => {
    const config = withDefaults({
      packageRules: [{ matchManagers: ["azure-pipelines"], enabled: true }],
    });
    const sim = await simulatePackageRules({ config, dep: { manager: "azure-pipelines" } });
    expect(sim.finalDependencyConfig.enabled).toBe(false);
    expect(sim.notes.join(" ")).toContain("no rule can enable an update of it");
  });

  it("does not report a discarded value as applied", async () => {
    const config = {
      packageRules: [
        { matchManagers: ["npm"], minimumReleaseAgePackageManager: "9 days", labels: ["x"] },
      ],
    };
    const sim = await simulatePackageRules({ config, dep: { manager: "npm" } });
    expect(sim.rules[0]?.merged?.map(({ key }) => key)).toEqual(["labels"]);
    expect(sim.rules[0]?.notes.join(" ")).toContain("ignores `minimumReleaseAgePackageManager`");
    expect(sim.finalDependencyConfig).not.toHaveProperty("minimumReleaseAgePackageManager");
  });
});
