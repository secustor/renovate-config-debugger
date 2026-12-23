/** Branch names Renovate creates, shared by the golden suite, which checks them
 *  against `flattenUpdates`, and the shimmed one. */
import type { DependencyDescriptor } from "../src/index";
import { npmDep } from "./helpers";

interface BranchCase {
  name: string;
  config: Record<string, unknown>;
  dep: DependencyDescriptor;
  branchName: string;
  groupName?: string;
}

const patch: DependencyDescriptor = { ...npmDep, newMajor: 4, newMinor: 17 };
const minor: DependencyDescriptor = {
  ...npmDep,
  updateType: "minor",
  newValue: "4.18.0",
  newMajor: 4,
  newMinor: 18,
};
const major: DependencyDescriptor = {
  ...npmDep,
  updateType: "major",
  newValue: "5.0.0",
  newMajor: 5,
  newMinor: 0,
};
const everything = { packageRules: [{ matchManagers: ["npm"], groupName: "All of it" }] };

export const BRANCH_CASES: BranchCase[] = [
  { name: "no group", config: {}, dep: patch, branchName: "renovate/lodash-4.x" },
  {
    name: "a scoped package",
    config: {},
    dep: { ...major, packageName: "@types/node", depName: "@types/node" },
    branchName: "renovate/node-5.x",
  },
  {
    name: "separateMinorPatch",
    config: { separateMinorPatch: true },
    dep: patch,
    branchName: "renovate/lodash-4.17.x",
  },
  {
    name: "a grouped minor",
    config: everything,
    dep: minor,
    branchName: "renovate/all-of-it",
    groupName: "All of it",
  },
  {
    name: "a grouped major",
    config: everything,
    dep: major,
    branchName: "renovate/major-all-of-it",
    groupName: "All of it",
  },
  {
    name: "a grouped major without separateMajorMinor",
    config: { ...everything, separateMajorMinor: false },
    dep: major,
    branchName: "renovate/all-of-it",
    groupName: "All of it",
  },
  {
    name: "separateMultipleMajor",
    config: { ...everything, separateMultipleMajor: true },
    dep: major,
    branchName: "renovate/major-5-all-of-it",
    groupName: "All of it",
  },
  {
    name: "separateMultipleMinor",
    config: { ...everything, separateMultipleMinor: true },
    dep: minor,
    branchName: "renovate/minor-4.18-all-of-it",
    groupName: "All of it",
  },
  {
    name: "a grouped patch with separateMinorPatch",
    config: { ...everything, separateMinorPatch: true },
    dep: patch,
    branchName: "renovate/patch-all-of-it",
    groupName: "All of it",
  },
  {
    name: "a replacement ignores groupName",
    config: everything,
    dep: { ...major, updateType: "replacement" },
    branchName: "renovate/lodash-replacement",
  },
  {
    name: "a groupName template and a groupSlug",
    config: {
      packageRules: [
        {
          matchManagers: ["npm"],
          groupName: "{{depType}} of {{parentDir}}",
          groupSlug: "S {{manager}}",
        },
      ],
    },
    dep: { ...minor, packageFile: "packages/web/package.json" },
    branchName: "renovate/s-npm",
    groupName: "dependencies of web",
  },
  {
    name: "additionalBranchPrefix and sourceUrl fields",
    config: {
      additionalBranchPrefix: "{{packageFileDir}}/",
      branchTopic: "{{{sourceRepoOrg}}}-{{{sourceRepoName}}}",
    },
    dep: {
      ...minor,
      packageFile: "packages/web/package.json",
      sourceUrl: "https://github.com/Lodash/lodash",
    },
    branchName: "renovate/packages/web/Lodash-lodash",
  },
  {
    name: "hashedBranchLength",
    config: { ...everything, hashedBranchLength: 30 },
    dep: minor,
    branchName: "renovate/8307ac2ba4029a9bfe9c3",
    groupName: "All of it",
  },
  {
    name: "sharedVariableName",
    config: {},
    dep: { ...minor, sharedVariableName: "lodash.version" },
    branchName: "renovate/lodash.version",
    groupName: "lodash.version",
  },
  {
    name: "a docker pin takes the datasource's group",
    config: {},
    dep: {
      manager: "dockerfile",
      datasource: "docker",
      packageName: "node",
      packageFile: "Dockerfile",
      updateType: "pin",
    },
    branchName: "renovate/digests-pin",
    groupName: "Docker digests",
  },
  {
    name: "lock file maintenance",
    config: { lockFileMaintenance: { enabled: true } },
    dep: { manager: "npm", updateType: "lockFileMaintenance" },
    branchName: "renovate/lock-file-maintenance",
  },
  {
    name: "lock file maintenance that a rule groups",
    config: { ...everything, lockFileMaintenance: { enabled: true } },
    dep: { manager: "npm", updateType: "lockFileMaintenance" },
    branchName: "renovate/lock-file-maintenance-all-of-it",
    groupName: "All of it",
  },
];
