/** Configs where Renovate's order of evaluation decides the outcome, shared by
 *  the golden and the shimmed simulator suites. */
import type { DependencyDescriptor } from "../src/index";
import { npmDep } from "./helpers";

interface SimulateCase {
  name: string;
  config: Record<string, unknown>;
  dep: DependencyDescriptor;
  /** Values that show the case exercised what its name says. */
  expected: Record<string, unknown>;
}

const major: DependencyDescriptor = { ...npmDep, updateType: "major", newValue: "5.0.0" };
const UPSTREAM = "https://github.com/lodash/lodash";

export const SIMULATE_CASES: SimulateCase[] = [
  {
    name: "a rule's automerge wins over the major block, in the second pass",
    config: {
      automerge: false,
      major: { automerge: false },
      packageRules: [{ matchPackageNames: ["lodash"], automerge: true }],
    },
    dep: major,
    expected: { automerge: true },
  },
  {
    name: "a rule's groupName wins over the pin block",
    config: {
      pin: { groupName: "from block", rebaseWhen: "behind-base-branch" },
      packageRules: [{ matchManagers: ["npm"], groupName: "from rule" }],
    },
    dep: { ...npmDep, updateType: "pin" },
    expected: { groupName: "from rule", rebaseWhen: "behind-base-branch" },
  },
  {
    name: "a rule sees what the update-type block set",
    config: {
      minor: { groupName: "minors" },
      packageRules: [{ matchJsonata: ["groupName = 'minors'"], automerge: true }],
    },
    dep: { ...npmDep, updateType: "minor" },
    expected: { automerge: true },
  },
  {
    name: "lock file maintenance merges its block before each pass",
    config: {
      lockFileMaintenance: { enabled: true, automerge: true, groupName: "locks" },
      packageRules: [
        { matchJsonata: ["groupName = 'locks'"], prPriority: 3 },
        { matchUpdateTypes: ["lockFileMaintenance"], automerge: false },
      ],
    },
    dep: { manager: "npm", updateType: "lockFileMaintenance" },
    expected: { automerge: false, prPriority: 3 },
  },
  {
    name: "matchJsonata sees a groupName an earlier rule set",
    config: {
      packageRules: [
        { matchPackageNames: ["lodash"], groupName: "ui" },
        { matchJsonata: ["groupName = 'ui'"], automerge: true },
      ],
    },
    dep: npmDep,
    expected: { automerge: true },
  },
  {
    name: "matchSourceUrls sees a sourceUrl an earlier rule set",
    config: {
      packageRules: [
        { matchPackageNames: ["lodash"], sourceUrl: UPSTREAM },
        { matchSourceUrls: [UPSTREAM], groupName: "lodash" },
      ],
    },
    dep: npmDep,
    expected: { groupName: "lodash" },
  },
  {
    name: "matchSourceUrls sees a sourceUrl a LATER rule set, in the second pass",
    config: {
      packageRules: [
        { matchSourceUrls: [UPSTREAM], groupName: "lodash" },
        { matchPackageNames: ["lodash"], sourceUrl: UPSTREAM },
      ],
    },
    dep: npmDep,
    expected: { groupName: "lodash" },
  },
  {
    name: "matchDatasources sees an overrideDatasource",
    config: {
      packageRules: [
        { matchDatasources: ["npm"], overrideDatasource: "github-tags", addLabels: ["was-npm"] },
        { matchDatasources: ["github-tags"], automerge: true },
      ],
    },
    dep: npmDep,
    // The first rule no longer matches in the second pass, so it appends once.
    expected: { automerge: true, datasource: "github-tags", addLabels: ["was-npm"] },
  },
  {
    name: "a global force.enabled keeps the update a rule disables",
    config: {
      force: { enabled: true },
      packageRules: [{ matchPackageNames: ["lodash"], enabled: false }],
    },
    dep: npmDep,
    expected: { enabled: true, skipReason: undefined },
  },
  {
    name: "enabled: false on an already disabled config still sets the skip reason",
    config: { enabled: false, packageRules: [{ matchManagers: ["npm"], enabled: false }] },
    dep: npmDep,
    expected: { enabled: false, skipReason: "package-rules" },
  },
  {
    name: "appending options hold the entries of both passes",
    config: { packageRules: [{ matchManagers: ["npm"], addLabels: ["a"], description: ["why"] }] },
    dep: npmDep,
    expected: { addLabels: ["a", "a"], description: ["why", "why"] },
  },
  {
    // The rule still matches in the second pass, so Renovate prefixes twice.
    name: "override templates compile against the config so far, once per pass",
    config: {
      packageRules: [
        {
          matchDatasources: ["npm"],
          overrideDepName: "{{depName}}-{{newValue}}",
          overridePackageName: "mirror/{{packageName}}",
          sourceUrl: "https://example.com/{{{depName}}}",
        },
      ],
    },
    dep: { ...npmDep, newValue: "5" },
    expected: {
      depName: "lodash-5-5",
      packageName: "mirror/mirror/lodash",
      sourceUrl: "https://example.com/lodash-5-5",
    },
  },
  {
    name: "matchPackageNames sees a compiled overridePackageName",
    config: {
      packageRules: [
        { matchPackageNames: ["lodash"], overridePackageName: "mirror/{{packageName}}" },
        { matchPackageNames: ["mirror/lodash"], groupName: "mirrored" },
      ],
    },
    dep: npmDep,
    expected: { packageName: "mirror/lodash", groupName: "mirrored" },
  },
  {
    name: "isMajor is set before the rules run",
    config: { packageRules: [{ matchJsonata: ["isMajor"], prPriority: 9 }] },
    dep: major,
    expected: { prPriority: 9 },
  },
  {
    name: "the manager block is merged before the rules",
    config: { automerge: false, npm: { automerge: true, labels: ["npm"] } },
    dep: npmDep,
    expected: { automerge: true, labels: ["npm"] },
  },
  {
    name: "a rule wins over the manager block, and sees what it set",
    config: {
      npm: { automerge: true, groupName: "npm" },
      packageRules: [{ matchJsonata: ["groupName = 'npm'"], automerge: false }],
    },
    dep: npmDep,
    expected: { automerge: false, groupName: "npm" },
  },
  {
    name: "an update-type block inside the manager block",
    config: { npm: { major: { labels: ["breaking"] } }, major: { automerge: true } },
    dep: major,
    expected: { labels: ["breaking"], automerge: true },
  },
  {
    name: "packageRules of the manager block come after all other rules",
    config: {
      npm: { packageRules: [{ matchPackageNames: ["lodash"], groupName: "from block" }] },
      packageRules: [{ matchPackageNames: ["lodash"], groupName: "from rules" }],
    },
    dep: npmDep,
    expected: { groupName: "from block" },
  },
  {
    name: "matchCategories sees the manager's categories",
    config: { packageRules: [{ matchCategories: ["js"], labels: ["frontend"] }] },
    dep: npmDep,
    expected: { labels: ["frontend"] },
  },
  {
    name: "the datasource's defaults win over the config",
    config: { commitMessageTopic: "mine", pin: { groupName: "mine" } },
    dep: {
      manager: "dockerfile",
      datasource: "docker",
      packageName: "node",
      packageFile: "docker/web/Dockerfile",
      updateType: "pin",
    },
    expected: {
      commitMessageTopic: "{{{depName}}} Docker tag",
      groupName: "Docker digests",
      parentDir: "web",
      packageFileDir: "docker/web",
    },
  },
  {
    name: "options for the whole lock file keep the manager's value",
    config: {
      minimumReleaseAgePackageManager: null,
      npm: { minimumReleaseAgePackageManager: "3 days" },
      patch: { minimumReleaseAgePackageManagerSync: true },
      minimumReleaseAgePackageManagerSync: false,
      packageRules: [
        {
          matchPackageNames: ["lodash"],
          minimumReleaseAgePackageManager: "9 days",
          automerge: true,
        },
      ],
    },
    dep: npmDep,
    expected: {
      minimumReleaseAgePackageManager: "3 days",
      minimumReleaseAgePackageManagerSync: false,
      automerge: true,
    },
  },
];
