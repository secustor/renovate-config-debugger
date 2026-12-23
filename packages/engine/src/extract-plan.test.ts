import { describe, expect, it } from "vitest";
import { managerExtractConfig, planExtraction, planManager } from "./extract-plan";
import { getDefaultConfig } from "./renovate-adapter";

/** Renovate's defaults with `config` on top, the way a run's final config looks. */
function finalConfig(config: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...getDefaultConfig(), ...config };
}

const BLOCK = { customType: "regex", managerFilePatterns: ["/versions\\.txt$/", "**/*.env"] };

describe("planExtraction", () => {
  it("names the managers that claim a file, the disabled ones included", () => {
    const { claims } = planExtraction("flake.nix", finalConfig());
    expect(claims).toEqual([
      {
        manager: "nix",
        matchedPatterns: ["/(^|/)flake\\.nix$/"],
        notRunBecause: ["manager-disabled"],
      },
    ]);
  });

  it("lists every custom block with the patterns that match", () => {
    const { claims } = planExtraction(
      "build/versions.txt",
      finalConfig({ customManagers: [{ ...BLOCK, managerFilePatterns: ["other"] }, BLOCK] }),
    );
    expect(claims).toEqual([
      {
        manager: "custom.regex",
        customManager: 0,
        matchedPatterns: [],
        notRunBecause: ["no-pattern-match"],
      },
      {
        manager: "custom.regex",
        customManager: 1,
        matchedPatterns: ["/versions\\.txt$/"],
        notRunBecause: [],
      },
    ]);
  });

  it("reports which ignorePaths and includePaths entries match", () => {
    const ignored = planExtraction("node_modules/a/package.json", finalConfig());
    expect(ignored.fileSelection).toEqual({
      selected: false,
      ignoredBy: ["**/node_modules/**"],
      includedBy: [],
    });
    expect(ignored.claims[0]).toMatchObject({ notRunBecause: ["path-filtered"] });

    const included = finalConfig({ includePaths: ["apps/**", "package.json"] });
    expect(planExtraction("apps/a/package.json", included).fileSelection).toMatchObject({
      selected: true,
      includedBy: ["apps/**"],
    });
    expect(planExtraction("lib/package.json", included).fileSelection.selected).toBe(false);
  });

  it("gives every reason a manager does not run, not just the first", () => {
    const config = finalConfig({
      enabledManagers: ["custom.regex"],
      npm: { managerFilePatterns: ["/package\\.json$/"], ignorePaths: ["old"], enabled: false },
      customManagers: [{ ...BLOCK, managerFilePatterns: ["old/*"] }],
    });
    const { claims } = planExtraction("old/package.json", config);
    expect(claims.find((claim) => claim.manager === "npm")?.notRunBecause).toEqual([
      "not-in-enabledManagers",
      "manager-disabled",
      "path-filtered",
    ]);
    expect(claims.find((claim) => claim.customManager === 0)?.notRunBecause).toEqual([]);
  });

  it("runs nothing when the repository is disabled", () => {
    const { claims } = planExtraction("package.json", finalConfig({ enabled: false }));
    expect(claims[0]?.notRunBecause).toEqual(["repository-disabled"]);
  });

  it("does not run a block with a customType Renovate does not know", () => {
    const config = finalConfig({ customManagers: [{ ...BLOCK, customType: "yamlpath" }] });
    expect(planExtraction("a.env", config).claims).toEqual([
      {
        manager: "custom.yamlpath",
        customManager: 0,
        matchedPatterns: ["**/*.env"],
        notRunBecause: ["unknown-customType"],
      },
    ]);
  });
});

it("plans a manager whose patterns do not match, for a caller that forces it", () => {
  expect(planManager("deploy.yaml", finalConfig(), "kubernetes").notRunBecause).toEqual([
    "no-pattern-match",
  ]);
});

it("hands the extractor the repository's options under the manager's and the block's", () => {
  const config = finalConfig({
    registryAliases: { a: "b" },
    regex: { registryAliases: { c: "d" } },
  });
  expect(managerExtractConfig(config, "regex", BLOCK)).toMatchObject({
    ...BLOCK,
    registryAliases: { a: "b", c: "d" },
  });
});
