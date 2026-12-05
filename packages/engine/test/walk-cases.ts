/** Repo-walk cases over the resolved per-manager config, shared by golden and shimmed. */
import type { ExtractableWalkOptions } from "../src/index";

export interface WalkCase {
  name: string;
  paths: string[];
  opts: ExtractableWalkOptions;
  /** path -> managers that must claim it; paths not listed must be unclaimed */
  expect: Record<string, string[]>;
}

const PRE_COMMIT = {
  enabled: false,
  managerFilePatterns: ["/(^|/)\\.pre-commit-config\\.ya?ml$/"],
};

export const WALK_CASES: WalkCase[] = [
  {
    name: "a pattern-less manager is reached through its resolved patterns",
    paths: ["k8s/deployment.yaml", "README.md"],
    opts: { managers: { kubernetes: { managerFilePatterns: ["/^k8s/.+\\.ya?ml$/"] } } },
    expect: { "k8s/deployment.yaml": ["kubernetes"] },
  },
  {
    name: "a disabled-by-default manager stays out even with a resolved config",
    paths: [".pre-commit-config.yaml"],
    opts: { managers: { "pre-commit": PRE_COMMIT } },
    expect: {},
  },
  {
    name: "a resolved enabled:true brings a disabled-by-default manager in",
    paths: [".pre-commit-config.yaml"],
    opts: { managers: { "pre-commit": { ...PRE_COMMIT, enabled: true } } },
    expect: { ".pre-commit-config.yaml": ["pre-commit"] },
  },
  {
    name: "a user-disabled manager stays out",
    paths: ["package.json"],
    opts: { managers: { npm: { enabled: false } } },
    expect: {},
  },
  {
    name: "a top-level enabled:false claims nothing, built-in or custom",
    paths: ["package.json", "Dockerfile"],
    opts: {
      enabled: false,
      customManagers: [{ customType: "regex", managerFilePatterns: ["/^Dockerfile$/"] }],
    },
    expect: {},
  },
  {
    name: "enabledManagers keeps only the listed managers",
    paths: ["package.json", ".github/workflows/ci.yml"],
    opts: { enabledManagers: ["github-actions"] },
    expect: { ".github/workflows/ci.yml": ["github-actions"] },
  },
  {
    name: "enabledManagers also filters custom managers",
    paths: ["package.json", "Dockerfile"],
    opts: {
      enabledManagers: ["custom.regex"],
      customManagers: [
        { customType: "regex", managerFilePatterns: ["/^Dockerfile$/"] },
        { customType: "jsonata", managerFilePatterns: ["/^package\\.json$/"] },
      ],
    },
    expect: { Dockerfile: ["custom.regex"] },
  },
];
