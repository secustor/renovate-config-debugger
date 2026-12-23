/**
 * Lookups for check-versions.node.test.ts, which compares them with Renovate's own
 * `fetchUpdates`, and check-versions.shimmed.test.ts, which runs them in the browser
 * module graph. Both compare with the same `expected`.
 */
import type { VersionCandidate, VersionCheck } from "../src/check-versions";
import type { DependencyDescriptor } from "../src/index";
import { getDefaultConfig } from "../src/renovate-adapter";

export interface VersionCase {
  name: string;
  config?: Record<string, unknown>;
  dep: DependencyDescriptor;
  candidates: string[];
  /** The release in use, which the registry has besides the candidates. */
  inUse?: string;
  /** Per candidate: the filter that dropped it, or `outcome newValue`. */
  expected: string[] | { stopped: string };
}

export function lookupConfig({ config }: VersionCase): Record<string, unknown> {
  return { ...getDefaultConfig(), ...config };
}

function summary({ outcome, droppedBy, newValue }: VersionCandidate): string {
  return droppedBy ?? `${outcome} ${newValue ?? ""}`;
}

export function summarize({ stopped, candidates }: VersionCheck): unknown {
  return stopped === undefined ? candidates.map(summary) : { stopped };
}

const npm = { depName: "a", manager: "npm", datasource: "npm" };
const docker = { depName: "a", manager: "dockerfile", datasource: "docker" };

export const VERSION_CASES: VersionCase[] = [
  // ---- Defects of the pinned Renovate, which the check has to show ----------
  {
    name: "nuget shortens a wildcard minor",
    dep: { depName: "a", manager: "nuget", datasource: "nuget", currentValue: "17.*" },
    candidates: ["17.0.0", "17.14.1"],
    expected: ["not-newer", "update 17.1*"],
  },
  {
    name: "maven widen replaces the range",
    config: { rangeStrategy: "widen" },
    dep: { depName: "a:b", manager: "maven", datasource: "maven", currentValue: "[1.0,2.0]" },
    candidates: ["1.5", "2.3.4"],
    expected: ["not-newer", "update [2.3,2.4]"],
  },
  {
    name: "debian writes the release number for a dated codename",
    dep: { ...docker, versioning: "debian", currentValue: "trixie-20261020" },
    candidates: ["trixie-20261027"],
    expected: ["downgrade 13"],
  },
  {
    name: "composer keeps a patch release out of allowedVersions",
    config: { packageRules: [{ matchPackageNames: ["a/b"], allowedVersions: "^2.4" }] },
    dep: { depName: "a/b", manager: "composer", datasource: "packagist", currentValue: "2.4.6" },
    candidates: ["2.4.7", "2.4.7-p1"],
    expected: ["update 2.4.7", "allowedVersions"],
  },
  {
    name: "apk sorts beta10 below beta9",
    config: { ignoreUnstable: false },
    dep: { depName: "a", datasource: "apk", manager: "regex", currentValue: "1.0_beta9" },
    candidates: ["1.0_beta10"],
    expected: ["not-newer"],
  },
  {
    name: "hashicorp cannot widen a pessimistic constraint",
    config: { rangeStrategy: "widen" },
    dep: {
      depName: "a/b",
      manager: "terraform",
      datasource: "terraform-provider",
      currentValue: "~> 4.69",
    },
    candidates: ["4.70.0", "5.3.0"],
    expected: ["not-newer", "no-change ~> 4.69"],
  },
  // ---- Filters ---------------------------------------------------------------
  {
    name: "one update for the major and one for the rest",
    dep: { ...npm, currentValue: "1.0.0" },
    candidates: ["0.9.0", "1.0.1", "1.1.0", "2.0.0", "3.0.0-rc.1", "nonsense"],
    inUse: "1.0.0",
    expected: [
      "not-newer",
      "superseded 1.0.1",
      "update 1.1.0",
      "update 2.0.0",
      "ignoreUnstable",
      "versioning",
    ],
  },
  {
    name: "extractVersion, then the versioning, then maxMajorIncrement",
    config: { extractVersion: "^app-(?<version>.+)$" },
    dep: { ...npm, currentValue: "1.0.0" },
    candidates: ["app-1.2.0", "1.3.0", "app-x", "app-20260101.0.0", "app-1.2.0"],
    inUse: "app-1.0.0",
    expected: ["update 1.2.0", "extractVersion", "versioning", "maxMajorIncrement", "update 1.2.0"],
  },
  {
    name: "extractVersion with semver groups",
    config: { extractVersion: "^r(?<major>\\d+)_(?<minor>\\d+)$" },
    dep: { ...npm, currentValue: "1.0.0" },
    candidates: ["r1_4", "r1_4_1"],
    inUse: "r1_0",
    expected: ["update 1.4.0", "extractVersion"],
  },
  {
    name: "versionCompatibility keeps the suffix",
    config: { versionCompatibility: "^(?<version>[^-]+)(?<compatibility>-.*)?$" },
    dep: { ...docker, currentValue: "21.0.1-jre" },
    candidates: ["21.0.2-jre", "21.0.3-jdk", "21.0.4"],
    inUse: "21.0.1-jre",
    expected: ["update 21.0.2-jre", "versionCompatibility", "versionCompatibility"],
  },
  {
    name: "docker suffixes are not compatible with each other",
    dep: { ...docker, currentValue: "21.0.1-jre" },
    candidates: ["21.0.2-jre", "21.0.3-jdk"],
    inUse: "21.0.1-jre",
    expected: ["update 21.0.2-jre", "compatibility"],
  },
  {
    name: "allowedVersions as a regex with a template",
    config: { allowedVersions: "/^{{major}}\\./" },
    dep: { ...npm, currentValue: "1.0.0" },
    candidates: ["1.1.0", "2.0.0"],
    inUse: "1.0.0",
    expected: ["update 1.1.0", "allowedVersions"],
  },
  {
    name: "allowedVersions that nothing can parse",
    config: { allowedVersions: "not a range" },
    dep: { ...npm, currentValue: "1.0.0" },
    candidates: ["1.1.0"],
    inUse: "1.0.0",
    expected: {
      stopped:
        'Invalid `allowedVersions`: The following allowedVersions does not parse as a valid version or range with versioning="npm": "not a range". Renovate stops the whole run with this error',
    },
  },
  {
    name: "separateMultipleMajor offers every major",
    config: { separateMultipleMajor: true, separateMinorPatch: true },
    dep: { ...npm, currentValue: "1.0.0" },
    candidates: ["1.0.1", "1.1.0", "2.0.0", "3.0.0"],
    inUse: "1.0.0",
    expected: ["update 1.0.1", "update 1.1.0", "update 2.0.0", "update 3.0.0"],
  },
  // ---- Range strategies ------------------------------------------------------
  {
    name: "in range without a lock file",
    dep: { ...npm, depType: "dependencies", currentValue: "^1.0.0" },
    candidates: ["1.0.0", "1.2.0", "2.0.0"],
    expected: ["not-newer", "not-newer", "update ^2.0.0"],
  },
  {
    name: "in range with a lock file",
    dep: { ...npm, depType: "dependencies", currentValue: "^1.0.0", lockedVersion: "1.0.0" },
    candidates: ["1.2.0", "2.0.0"],
    inUse: "1.0.0",
    expected: ["update ^1.0.0", "update ^2.0.0"],
  },
  {
    name: "in-range-only",
    config: { rangeStrategy: "in-range-only" },
    dep: { ...npm, depType: "dependencies", currentValue: "^1.0.0", lockedVersion: "1.0.0" },
    candidates: ["1.2.0", "2.0.0"],
    inUse: "1.0.0",
    expected: ["update ^1.0.0", "in-range-only"],
  },
  {
    name: "pin",
    config: { rangeStrategy: "pin" },
    dep: { ...npm, currentValue: "^1.0.0" },
    candidates: ["1.2.0", "2.0.0"],
    expected: ["not-newer", "update ^2.0.0"],
  },
  {
    name: "a custom manager has no range strategy",
    config: { rangeStrategy: "bump" },
    dep: { depName: "a", manager: "regex", datasource: "npm", currentValue: "1.0.0" },
    candidates: ["1.2.0"],
    inUse: "1.0.0",
    expected: ["update 1.2.0"],
  },
  // ---- Which options reach the lookup ----------------------------------------
  {
    name: "a rule for one update type comes too late",
    config: {
      packageRules: [{ matchUpdateTypes: ["major"], allowedVersions: "<2" }],
      major: { rangeStrategy: "pin" },
    },
    dep: { ...npm, currentValue: "1.0.0" },
    candidates: ["2.0.0"],
    inUse: "1.0.0",
    expected: ["update 2.0.0"],
  },
  {
    name: "a manager block, and a rule on sourceUrl",
    config: {
      npm: { ignoreUnstable: false },
      packageRules: [
        {
          matchSourceUrls: ["https://github.com/a/a"],
          allowedVersions: "/^2/",
          extractVersion: "^never$",
        },
      ],
    },
    dep: { ...npm, currentValue: "1.0.0", sourceUrl: "https://github.com/a/a" },
    candidates: ["2.0.0-rc.1", "2.0.0", "3.0.0"],
    inUse: "1.0.0",
    // `ignoreUnstable: false` in the manager block lets the pre-release through.
    expected: ["superseded 2.0.0-rc.1", "update 2.0.0", "allowedVersions"],
  },
];
