import { describe, expect, it } from "vitest";
import { managerWalkConfigOf } from "./manager-walk-config";

describe("managerWalkConfigOf", () => {
  it("reads the merged patterns, the enabled flag and enabledManagers", () => {
    const config = managerWalkConfigOf({
      enabledManagers: ["npm", 3],
      npm: { managerFilePatterns: ["/package\\.json$/", 1], enabled: false },
      "pre-commit": { managerFilePatterns: ["/x/"], enabled: false },
      kubernetes: { managerFilePatterns: [] },
      vulnerabilityAlerts: { enabled: true },
      labels: ["a"],
    });
    expect(config).toEqual({
      managers: {
        npm: { managerFilePatterns: ["/package\\.json$/"], enabled: false },
        "pre-commit": { managerFilePatterns: ["/x/"], enabled: false },
        kubernetes: { managerFilePatterns: [] },
      },
      enabledManagers: ["npm"],
    });
  });

  it("carries a boolean top-level enabled and ignores other values", () => {
    expect(managerWalkConfigOf({ enabled: false }).enabled).toBe(false);
    expect(managerWalkConfigOf({ enabled: true }).enabled).toBe(true);
    expect(managerWalkConfigOf({ enabled: "no" })).not.toHaveProperty("enabled");
  });

  it("is empty for a run without a final config", () => {
    expect(managerWalkConfigOf(null)).toEqual({});
    expect(managerWalkConfigOf({})).toEqual({ managers: {}, enabledManagers: [] });
  });
});
