/** The rendered texts against Renovate's own lookup and branch code, with a stubbed registry. */
import datasources from "renovate/dist/modules/datasource/api.js";
import { compileCommitBody } from "renovate/dist/workers/repository/model/commit-body.js";
import { fetchUpdates } from "renovate/dist/workers/repository/process/fetch.js";
import {
  determineNewReplacementName,
  determineNewReplacementValue,
} from "renovate/dist/workers/repository/process/lookup/utils.js";
import { getPrUpdatesTable } from "renovate/dist/workers/repository/update/pr/body/updates-table.js";
import { branchifyUpgrades } from "renovate/dist/workers/repository/updates/branchify.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorMessage } from "../src/errors";
import type { DependencyDescriptor } from "../src/index";
import { resolveLookupOptions } from "../src/lookup-options";
import { resolveReplacement } from "../src/render-branch";
import { must } from "./helpers";
import { RENDER_CASES, type RenderCase, renderCase, renderConfig } from "./render-branch-cases";

function stubRegistry(deps: readonly DependencyDescriptor[], newerRelease?: string): void {
  for (const name of new Set(deps.map(({ datasource }) => datasource ?? ""))) {
    const datasource = must(datasources.get(name), `the ${name} datasource`);
    vi.spyOn(datasource, "getReleases").mockImplementation((asked) => {
      const { packageName } = asked as { packageName: string };
      const dep = must(
        deps.find((candidate) => candidate.packageName === packageName),
        packageName,
      );
      const versions = [
        dep.currentVersion ?? dep.lockedVersion ?? dep.currentValue,
        dep.updateType === "replacement" ? newerRelease : (dep.newVersion ?? dep.newValue),
      ].filter((version) => version !== undefined);
      return Promise.resolve({
        releases: versions.map((version) => ({ version })),
        ...(dep.sourceUrl === undefined ? {} : { sourceUrl: dep.sourceUrl }),
      });
    });
  }
}

/** The branch Renovate builds for the first update, from the extracted file on. */
async function upstreamBranch(testCase: RenderCase) {
  const { deps, newerRelease } = testCase;
  stubRegistry(deps, newerRelease);
  const { manager = "", packageFile, baseBranch, updateType } = must(deps[0], "an update");
  const config = {
    ...renderConfig(testCase),
    baseBranch,
    // Upstream `getBaseBranchConfig` sets it.
    hasBaseBranches: Array.isArray(testCase.config?.baseBranchPatterns),
    errors: [],
    warnings: [],
  };
  const file = {
    packageFile,
    // What a manager extracts; the lookup has to find the rest.
    deps: deps.map(
      ({ depName, packageName, datasource, depType, currentValue, lockedVersion }) => ({
        depName,
        packageName,
        datasource,
        ...(depType === undefined ? {} : { depType }),
        currentValue,
        ...(lockedVersion === undefined ? {} : { lockedVersion }),
      }),
    ),
  };
  const packageFiles = { [manager]: [file] };
  await fetchUpdates(config, packageFiles);
  const { branches } = await branchifyUpgrades(config, packageFiles);
  const branch = must(
    branches.find(({ upgrades }) => upgrades.some((upgrade) => upgrade.updateType === updateType)),
    `a ${updateType} branch`,
  );
  // Renovate also links the names to what the registry says about the package.
  for (const upgrade of branch.upgrades) {
    upgrade.depNameLinked = upgrade.depName;
    upgrade.newNameLinked = upgrade.newName;
  }
  return {
    commitMessage: compileCommitBody(branch, branch.commitMessage, branch),
    prTitle: branch.prTitle,
    prTable: getPrUpdatesTable(branch).trim().split("\n\n").slice(1).join("\n\n"),
  };
}

describe("renderBranch (golden)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(RENDER_CASES)("$name", async (testCase) => {
    const rendered = await renderCase(renderConfig(testCase), testCase.deps);
    if ("notRendered" in rendered) {
      throw new Error(rendered.notRendered);
    }
    const { commitMessage, prTitle } = must(rendered.titles[0], "a title");
    expect({ commitMessage, prTitle, prTable: rendered.prTable }).toEqual(
      await upstreamBranch(testCase),
    );
  });

  it("names the title of a replacement next to a version update", async () => {
    const replacement = must(
      RENDER_CASES.find(({ name }) => name === "a replacement"),
      "the case",
    );
    const upstream = await upstreamBranch({ ...replacement, newerRelease: "4.18.0" });
    const rendered = await renderCase(renderConfig(replacement), replacement.deps);
    expect(upstream.prTitle).toBe("Replace dependency lodash with lodash-es");
    expect("notes" in rendered ? rendered.notes.join("\n") : "").toContain(
      `the title is "${upstream.prTitle}"`,
    );
  });
});

const REPLACEMENTS: [string, Record<string, unknown>, DependencyDescriptor][] = [
  ["a literal name wins", { replacementName: "b", replacementNameTemplate: "c" }, {}],
  ["a version only", { replacementVersion: "2.0.0" }, {}],
  ["a range", { replacementName: "b", replacementVersion: "2.0.0" }, { currentValue: "^1.0.0" }],
  [
    "a major-only version for docker",
    { replacementName: "b", replacementVersionTemplate: "17" },
    { manager: "dockerfile", datasource: "docker", currentValue: "16" },
  ],
  [
    "a major-only version for cargo",
    { replacementName: "b", replacementVersion: "1" },
    { manager: "cargo", datasource: "crate", currentValue: "0.9.0" },
  ],
  [
    "a custom manager",
    { replacementNameTemplate: "x/{{packageName}}", replacementVersion: "2.0.0" },
    { manager: "regex" },
  ],
];

describe("resolveReplacement (golden)", () => {
  it.each(REPLACEMENTS)("%s", async (_name, options, fields) => {
    const dep: DependencyDescriptor = {
      depName: "a",
      packageName: "a",
      manager: "npm",
      datasource: "npm",
      currentValue: "1.0.0",
      ...fields,
    };
    const config = renderConfig({ config: { packageRules: [options] } });
    const { late } = await resolveLookupOptions(config, dep);
    const upstream = () => {
      try {
        return {
          newName: determineNewReplacementName(late),
          newValue: determineNewReplacementValue(late),
        };
      } catch (err) {
        return { error: errorMessage(err) };
      }
    };
    expect(await resolveReplacement({ config, dep })).toEqual(upstream());
  });
});
