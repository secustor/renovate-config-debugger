/**
 * Branches for render-branch.node.test.ts, which compares their texts with Renovate's
 * own lookup and `branchifyUpgrades`, and render-branch.shimmed.test.ts, which renders
 * them in the browser module graph. The latter compares with `expected`.
 */
import type { DependencyDescriptor } from "../src/index";
import { simulatePackageRules } from "../src/index";
import { getDefaultConfig } from "../src/renovate-adapter";
import { renderBranch, type RenderOutcome, resolveReplacement } from "../src/render-branch";

export interface RenderCase {
  name: string;
  config?: Record<string, unknown>;
  deps: DependencyDescriptor[];
  /** The commit message, and the PR title where it is another text. */
  expected: string[];
  /** The registry offers a newer version of a dependency that gets replaced. */
  newerRelease?: string;
}

export function renderConfig({ config }: Pick<RenderCase, "config">): Record<string, unknown> {
  return { ...getDefaultConfig(), semanticCommits: "disabled", ...config };
}

/** What `rcd` does for one branch: replacement, simulation, texts. */
export async function renderCase(
  config: Record<string, unknown>,
  deps: readonly DependencyDescriptor[],
): Promise<RenderOutcome> {
  const updates = [];
  for (const dep of deps) {
    const found =
      dep.updateType === "replacement" ? await resolveReplacement({ config, dep }) : undefined;
    const filled = found && "newName" in found ? { ...dep, ...found } : dep;
    updates.push(await simulatePackageRules({ config, dep: filled }));
  }
  return renderBranch({ config, updates });
}

const lodash: DependencyDescriptor = {
  depName: "lodash",
  packageName: "lodash",
  manager: "npm",
  datasource: "npm",
  depType: "dependencies",
  packageFile: "package.json",
  currentValue: "4.17.20",
};
const patch: DependencyDescriptor = { ...lodash, updateType: "patch", newValue: "4.17.21" };
const major: DependencyDescriptor = { ...lodash, updateType: "major", newValue: "5.0.0" };
const react: DependencyDescriptor = {
  ...lodash,
  depName: "react",
  packageName: "react",
  currentValue: "18.2.0",
  updateType: "minor",
  newValue: "18.3.1",
};
const replaced: DependencyDescriptor = { ...lodash, updateType: "replacement" };
const node: DependencyDescriptor = {
  depName: "node",
  packageName: "node",
  manager: "dockerfile",
  datasource: "docker",
  packageFile: "Dockerfile",
  currentValue: "20.1.0-alpine",
  updateType: "minor",
  newValue: "20.2.0-alpine",
};
const semantic = { semanticCommits: "enabled" };
const together = { packageRules: [{ matchManagers: ["npm"], groupName: "All of it" }] };
const toLodashEs = {
  packageRules: [
    { matchPackageNames: ["lodash"], replacementName: "lodash-es", replacementVersion: "4.17.21" },
  ],
};

export const RENDER_CASES: RenderCase[] = [
  { name: "a patch", deps: [patch], expected: ["Update dependency lodash to v4.17.21"] },
  {
    name: "a semantic patch",
    config: semantic,
    deps: [patch],
    expected: ["chore(deps): update dependency lodash to v4.17.21"],
  },
  { name: "a major", deps: [major], expected: ["Update dependency lodash to v5"] },
  {
    name: "a range",
    deps: [
      {
        ...major,
        currentValue: "^4.17.20",
        currentVersion: "4.17.20",
        newValue: "^5.0.0",
        newVersion: "5.0.0",
      },
    ],
    expected: ["Update dependency lodash to v5"],
  },
  {
    name: "a lock file update",
    config: { rangeStrategy: "update-lockfile" },
    deps: [
      {
        ...patch,
        currentValue: "^4.17.20",
        lockedVersion: "4.17.20",
        newValue: "^4.17.20",
        newVersion: "4.17.21",
      },
    ],
    expected: ["Update dependency lodash to v4.17.21"],
  },
  {
    name: "a docker tag",
    deps: [node],
    expected: ["Update node Docker tag to v20.2.0"],
  },
  {
    name: "templates of the user",
    config: {
      ...semantic,
      packageRules: [
        {
          matchPackageNames: ["lodash"],
          semanticCommitType: "fix",
          semanticCommitScope: "{{parentDir}}",
          commitMessageTopic: "{{depName}} in {{packageFile}}",
          commitMessageExtra: "from {{currentVersion}} to {{newVersion}}",
          commitMessageSuffix: "[{{datasource}}]",
          commitBody: "Major {{newMajor}} from {{{sourceUrl}}}",
          prTitle: "Bump {{{depName}}}",
        },
      ],
    },
    deps: [{ ...patch, packageFile: "apps/web/package.json", sourceUrl: "https://github.com/a/b" }],
    expected: [
      "fix(web): update lodash in apps/web/package.json from 4.17.20 to 4.17.21 [npm]\n\nMajor 4 from https://github.com/a/b",
      "bump lodash",
    ],
  },
  {
    name: "commitBodyTable",
    config: { commitBodyTable: true },
    deps: [patch],
    expected: [
      "Update dependency lodash to v4.17.21\n\n" +
        "| datasource | package | from    | to      |\n" +
        "| ---------- | ------- | ------- | ------- |\n" +
        "| npm        | lodash  | 4.17.20 | 4.17.21 |\n",
      "Update dependency lodash to v4.17.21",
    ],
  },
  {
    name: "several base branches",
    config: { baseBranchPatterns: ["main", "next"] },
    deps: [{ ...patch, baseBranch: "next" }],
    expected: [
      "Update dependency lodash to v4.17.21",
      "Update dependency lodash to v4.17.21 (next)",
    ],
  },
  {
    name: "a group",
    config: together,
    deps: [react, patch],
    expected: ["Update All of it"],
  },
  {
    name: "a group at one version",
    config: together,
    deps: [react, { ...react, depName: "react-dom", packageName: "react-dom" }],
    expected: ["Update All of it to v18.3.1"],
  },
  {
    name: "a semantic group with two commit types",
    config: {
      ...semantic,
      packageRules: [
        { matchManagers: ["npm"], groupName: "All of it" },
        { matchPackageNames: ["react"], semanticCommitType: "fix" },
      ],
    },
    deps: [react, patch],
    expected: ["fix(deps): update all of it"],
  },
  {
    name: "a major group",
    config: together,
    deps: [major, { ...react, updateType: "major", newValue: "19.0.0" }],
    expected: ["Update All of it", "Update All of it (major)"],
  },
  {
    name: "a group of one",
    config: together,
    deps: [patch],
    expected: ["Update dependency lodash to v4.17.21"],
  },
  {
    name: "a replacement",
    config: toLodashEs,
    deps: [replaced],
    expected: ["Replace dependency lodash with lodash-es 4.17.21"],
  },
  {
    name: "a semantic replacement in a group",
    config: { ...semantic, packageRules: [...together.packageRules, ...toLodashEs.packageRules] },
    deps: [replaced],
    expected: ["chore(deps): replace dependency lodash with lodash-es 4.17.21"],
  },
  {
    name: "a replacement by templates",
    config: {
      packageRules: [
        {
          matchPackageNames: ["lodash"],
          replacementNameTemplate: "@acme/{{{packageName}}}",
          replacementVersionTemplate: "5.0.0",
        },
      ],
    },
    deps: [{ ...replaced, currentValue: "^4.17.20", currentVersion: "4.17.20" }],
    expected: ["Replace dependency lodash with @acme/lodash ^5.0.0"],
  },
];
