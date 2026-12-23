import { describe, expect, it } from "vitest";
import { getDefaultConfig, mergeChildConfig } from "./renovate-adapter";
import { newVersionParts } from "./simulate-branch";
import { type DependencyDescriptor, simulatePackageRules } from "./simulate-package-rules";

async function simulate(config: Record<string, unknown>, dep: DependencyDescriptor) {
  return simulatePackageRules({
    config: { ...mergeChildConfig(getDefaultConfig(), config) },
    dep: { manager: "npm", datasource: "npm", ...dep },
  });
}

describe("newVersionParts", () => {
  it("reads a version, a simple range and newVersion", () => {
    expect(newVersionParts({ newValue: "18.2.0" })).toEqual({ newMajor: 18, newMinor: 2 });
    expect(newVersionParts({ newValue: "^18.2.0", versioning: "npm" })).toEqual({
      newMajor: 18,
      newMinor: 2,
    });
    expect(newVersionParts({ newValue: ">=1 <3", newVersion: "2.1.0" })).toEqual({
      newMajor: 2,
      newMinor: 1,
    });
  });

  it("does not guess from another range", () => {
    expect(newVersionParts({ newValue: ">=1 <3", versioning: "npm" })).toEqual({});
    expect(newVersionParts({})).toEqual({});
  });
});

describe("the simulated branch", () => {
  it("names the fields the update leaves unset", async () => {
    const { branch } = await simulate({}, { depName: "react", updateType: "major" });
    expect(branch).toEqual({ branchName: "renovate/react-{newMajor}.x", missing: ["newMajor"] });
    const grouped = await simulate(
      { groupName: "all", separateMultipleMinor: true },
      { depName: "react", updateType: "minor" },
    );
    expect(grouped.branch).toMatchObject({
      branchName: "renovate/minor-{newMajor}.{newMinor}-all",
      missing: ["newMajor", "newMinor"],
    });
  });

  it("is absent for an update Renovate does not raise", async () => {
    const { branch } = await simulate(
      { packageRules: [{ matchPackageNames: ["a"], enabled: false }] },
      { depName: "a" },
    );
    expect(branch).toBeUndefined();
  });

  it("names a lock file only update", async () => {
    const dep = { depName: "a", updateType: "minor", currentValue: "^1.0.0", newValue: "^1.0.0" };
    const { branch } = await simulate({ rangeStrategy: "update-lockfile" }, dep);
    expect(branch?.branchName).toBe("renovate/a-1.x-lockfile");
  });

  it("holds a pending update only under internalChecksFilter strict", async () => {
    const dep = { depName: "a", newValue: "1.0.0", pending: true };
    const strict = await simulate({}, dep);
    expect(strict.branch?.pending).toBe(true);
    expect(strict.rawFinalConfig).not.toHaveProperty("pending");
    const flexible = await simulate({ internalChecksFilter: "flexible" }, dep);
    expect(flexible.branch?.pending).toBe(false);
    expect(flexible.notes.join(" ")).toContain("creates the branch although the update is pending");
  });

  it("adds the base branch to the prefix when there are several", async () => {
    const dep = { depName: "a", newValue: "1.0.0", baseBranch: "main" };
    const several = await simulate({ baseBranchPatterns: ["main", "dev"] }, dep);
    expect(several.branch?.branchName).toBe("renovate/main-a-1.x");
    expect(several.finalDependencyConfig).not.toHaveProperty("branchPrefix");
    const one = await simulate({ baseBranchPatterns: ["main"] }, dep);
    expect(one.branch?.branchName).toBe("renovate/a-1.x");
  });

  it("reports a template that Renovate would throw on", async () => {
    const { branch, notes } = await simulate({ branchTopic: "{{#if}}" }, { depName: "a" });
    expect(branch).toBeUndefined();
    expect(notes.join(" ")).toContain("a real Renovate run would throw here");
  });

  it("does not match name rules for lock file maintenance", async () => {
    const { branch, missingInputs, notes, rules } = await simulate(
      {
        lockFileMaintenance: { enabled: true },
        packageRules: [{ matchPackageNames: ["*"], groupName: "all" }],
      },
      { depName: "react", updateType: "lockFileMaintenance" },
    );
    expect(rules[0]?.verdict).toBe("no-match");
    expect(missingInputs.rules).toBe(0);
    expect(branch?.branchName).toBe("renovate/lock-file-maintenance");
    expect(notes.join(" ")).toContain("`depName`, `datasource` ignored");
  });
});
