/**
 * The shared fixture table for the extraction golden/shimmed pair (roadmap
 * 078): one real package file per mapped manager. Golden runs it with the
 * REAL renovate modules (fs reads under GlobalConfig.localDir) and writes the
 * file snapshots; shimmed runs the browser module graph (in-memory fs) and
 * must reproduce them byte-for-byte — these double as the drift net for
 * Renovate bump PRs.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXTRACT_CASES_A } from "./extract-cases-a";
import { EXTRACT_CASES_B } from "./extract-cases-b";
import { EXTRACT_CASES_C } from "./extract-cases-c";

export interface ExtractCase {
  /**
   * path under fixtures/extract/, written as the file is NAMED in a real repo
   * (the broad sweep groups by manager subdir); on disk every fixture carries
   * an extra `.fixture` suffix, which `extractFixture` appends — plus, where a
   * scanner globs the name rather than reads it, a name it does not glob.
   */
  fixture: string;
  /** the repo-relative path the file is extracted AS */
  fileName: string;
  manager: string;
  /** snapshot key; the manager's name unless it has several cases */
  snapshot?: string;
  /** depNames that must be among the extracted deps */
  expectDeps: string[];
}

/** The original 078 launch set; the broad sweep's batches follow below. */
const CORE_CASES: ExtractCase[] = [
  {
    fixture: "package.json",
    fileName: "package.json",
    manager: "npm",
    expectDeps: ["lodash", "react", "typescript", "vitest"],
  },
  {
    fixture: "pnpm-workspace.yaml",
    fileName: "pnpm-workspace.yaml",
    manager: "npm",
    snapshot: "npm-pnpm-workspace",
    expectDeps: ["react", "typescript", "webpack>acorn"],
  },
  {
    fixture: "yarnrc.yml",
    fileName: ".yarnrc.yml",
    manager: "npm",
    snapshot: "npm-yarnrc",
    expectDeps: ["react", "lodash"],
  },
  {
    // on disk it is `container`: the `.fixture` suffix does not hide a
    // `Dockerfile.fixture` (or a `Containerfile.fixture`) from a name glob.
    fixture: "container",
    fileName: "Dockerfile",
    manager: "dockerfile",
    expectDeps: ["node", "golang"],
  },
  {
    fixture: "ci.yml",
    fileName: ".github/workflows/ci.yml",
    manager: "github-actions",
    expectDeps: ["actions/checkout", "actions/setup-node"],
  },
  {
    fixture: "go.mod",
    fileName: "go.mod",
    manager: "gomod",
    expectDeps: ["github.com/pkg/errors", "golang.org/x/mod"],
  },
  {
    fixture: "requirements.txt",
    fileName: "requirements.txt",
    manager: "pip_requirements",
    expectDeps: ["requests", "flask", "urllib3"],
  },
  {
    fixture: "pyproject.toml",
    fileName: "pyproject.toml",
    manager: "pep621",
    expectDeps: ["httpx", "pydantic", "pytest"],
  },
  {
    fixture: "values.yaml",
    fileName: "values.yaml",
    manager: "helm-values",
    expectDeps: ["nginx"],
  },
  {
    fixture: "Cargo.toml",
    fileName: "Cargo.toml",
    manager: "cargo",
    expectDeps: ["serde", "tokio", "insta"],
  },
  {
    fixture: "App.csproj",
    fileName: "src/App/App.csproj",
    manager: "nuget",
    expectDeps: ["Newtonsoft.Json", "Serilog"],
  },
  {
    fixture: "pom.xml",
    fileName: "pom.xml",
    manager: "maven",
    expectDeps: ["org.apache.commons:commons-lang3", "com.google.guava:guava"],
  },
];

export const EXTRACT_CASES: ExtractCase[] = [
  ...CORE_CASES,
  ...EXTRACT_CASES_A,
  ...EXTRACT_CASES_B,
  ...EXTRACT_CASES_C,
];

/**
 * Reads a fixture by the name the file carries in a real repo. The `.fixture`
 * suffix on disk is what keeps these out of dependency scanners: a `go.mod`,
 * `pom.xml`, `Cargo.lock` or `requirements.txt` sitting in the tree is read as
 * one of THIS repo's manifests (osv-scanner reported CVEs against the pinned
 * versions here), so the bytes stay real while the file name is not a manifest
 * name. Keep the suffix when adding a fixture — and where a scanner matches the
 * name by glob rather than by content (`*Dockerfile*`), rename past that too.
 */
export function extractFixture(name: string): string {
  return readFileSync(join(import.meta.dirname, "fixtures", "extract", `${name}.fixture`), "utf8");
}

export function extractSnapshotPath({ manager, snapshot = manager }: ExtractCase): string {
  return `__snapshots__/extract-${snapshot}.json`;
}

/** The npm manager's non-package.json files that yield no rows, and why. */
export const NPM_FILE_FAILURES: {
  name: string;
  fileName: string;
  content: string;
  reason: string;
  message: string;
  unreadKeys?: string[];
}[] = [
  {
    name: "a workspace file whose only versions sit in configDependencies",
    fileName: "pnpm-workspace.yaml",
    content: 'packages: ["apps/*"]\nconfigDependencies:\n  my-config: 1.0.0\n',
    reason: "no-deps",
    message: "it does not read these top-level keys: configDependencies",
    unreadKeys: ["configDependencies"],
  },
  {
    name: "a .yarnrc.yml without a catalog",
    fileName: "apps/web/.yarnrc.yml",
    content: "nodeLinker: node-modules\n",
    reason: "no-deps",
    message: "it does not read these top-level keys: nodeLinker",
    unreadKeys: ["nodeLinker"],
  },
  {
    name: "a workspace file that does not fit the schema",
    fileName: "pnpm-workspace.yaml",
    content: "catalog:\n  react: 18\n",
    reason: "file-skipped",
    message: "skips the whole file: catalog.react: ",
  },
  {
    name: "a .yarnrc.yml that does not fit the schema",
    fileName: ".yarnrc.yml",
    content: "catalog:\n  react: 18\n",
    reason: "file-skipped",
    message: "skips the whole file: catalog.react: ",
  },
  {
    name: "an override selector the parser rejects",
    fileName: "pnpm-workspace.yaml",
    content: 'overrides:\n  "a>b:peer": 1.0.0\n',
    reason: "extract-error",
    message: "it aborts the run for the whole repository",
  },
];

/** Files that select a registry; every URL here carries a credential the result must not. */
export const REGISTRY_CASES: {
  manager: string;
  fileName: string;
  content: string;
  /** fields of the extracted file */
  file: Record<string, unknown>;
  /** `registryUrls`, and where it is from, per depName */
  rows: Record<string, { registryUrls?: unknown; registryUrlsFrom?: string }>;
}[] = [
  {
    manager: "smithy",
    fileName: "smithy-build.json",
    content: JSON.stringify({
      maven: {
        dependencies: ["software.amazon.smithy:smithy-aws-traits:1.50.0"],
        repositories: [{ url: "https://user:s3cret@maven.example.com/releases" }],
      },
    }),
    file: { registryUrls: ["https://maven.example.com/releases"] },
    rows: {
      "software.amazon.smithy:smithy-aws-traits": {
        registryUrls: ["https://maven.example.com/releases"],
        registryUrlsFrom: "file",
      },
    },
  },
  {
    manager: "poetry",
    fileName: "pyproject.toml",
    content: `[tool.poetry.dependencies]
python = "^3.10"
requests = "2.31.0"
[[tool.poetry.source]]
name = "private"
url = "https://user:s3cret@pypi.example.com/simple"
priority = "primary"
`,
    file: {
      registryUrls: ["https://pypi.example.com/simple"],
      extractedConstraints: { python: "^3.10" },
    },
    rows: {
      // poetry's explicit null: the python row does not come from the file's registry
      python: { registryUrls: null },
      requests: { registryUrls: ["https://pypi.example.com/simple"], registryUrlsFrom: "file" },
    },
  },
  {
    manager: "pip_requirements",
    fileName: "requirements.txt",
    content: `--index-url https://user:s3cret@pypi.example.com/simple
--extra-index-url https://s3cret-token-0123456789@extra.example.com/simple
requests==2.31.0
git+https://user:s3cret@git.example.com/acme/tool.git@v1.0.0
`,
    file: {
      registryUrls: ["https://pypi.example.com/simple"],
      additionalRegistryUrls: ["https://extra.example.com/simple"],
    },
    rows: {
      requests: { registryUrls: ["https://pypi.example.com/simple"], registryUrlsFrom: "file" },
      tool: { registryUrls: ["https://pypi.example.com/simple"], registryUrlsFrom: "file" },
    },
  },
];

/** Registries that a support file sets, each URL with credentials in it. */
export const SUPPORT_REGISTRY_CASES: {
  manager: string;
  fileName: string;
  content: string;
  support: { fileName: string; content: string };
  registryUrls: string[];
}[] = [
  {
    manager: "nuget",
    fileName: "src/App.csproj",
    content:
      '<Project><ItemGroup><PackageReference Include="Serilog" Version="3.1.1" /></ItemGroup></Project>',
    support: {
      fileName: "NuGet.config",
      content: `<configuration><packageSources><clear />
<add key="private" value="https://user:s3cret@nuget.example.com/v3/index.json" />
</packageSources></configuration>`,
    },
    registryUrls: ["https://nuget.example.com/v3/index.json"],
  },
  {
    manager: "cargo",
    fileName: "Cargo.toml",
    content: '[dependencies]\nacme = { version = "1.0.0", registry = "private" }\n',
    support: {
      fileName: ".cargo/config.toml",
      content: '[registries.private]\nindex = "https://user:s3cret@crates.example.com/git/index"\n',
    },
    registryUrls: ["https://crates.example.com/git/index"],
  },
  {
    manager: "npm",
    fileName: "packages/web/package.json",
    content: JSON.stringify({ dependencies: { react: "17.0.0" } }),
    support: {
      fileName: ".yarnrc.yml",
      content: "npmRegistryServer: https://user:s3cret@npm.example.com/\n",
    },
    registryUrls: ["https://npm.example.com/"],
  },
];
