import { act, render } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  type CustomManagerBlocks,
  type ManagerWalkConfig,
  type RepoDeps,
  useRepoDeps,
} from "./use-repo-deps";
import { EMPTY_REPO_DEPS } from "./repo-deps";
import type { LoadedRepo } from "@/types/repo";

/**
 * The invalidation half of discovery: `ensure`'s IDENTITY is what re-fires the
 * shell's effect (its other deps are only which tab is open), so a callback
 * that outlived the discovery key left an already-open Dependencies tab or
 * Extract phase stranded on "Reading …'s package files…" forever.
 */

const { loadEngine, loadRepoTree, loadRepoFile } = vi.hoisted(() => ({
  loadEngine: vi.fn(),
  loadRepoTree: vi.fn(),
  loadRepoFile: vi.fn(),
}));
vi.mock("@/platform/engine-chunk", () => ({ loadEngine }));
vi.mock("@/platform/run", () => ({ loadRepoTree, loadRepoFile }));

const REPO: LoadedRepo = { platform: "github", repo: "acme/app", suppressTokens: false };

/** The hook's latest return, published from an effect rather than from render
 *  (`react(globals)`) — which is also when the assertions read it. */
const seen: RepoDeps = { ensure: () => undefined, view: EMPTY_REPO_DEPS };

function Harness({
  customManagers,
  walkConfig,
}: {
  customManagers: CustomManagerBlocks;
  walkConfig?: ManagerWalkConfig;
}) {
  const deps = useRepoDeps(REPO, customManagers, walkConfig);
  useEffect(() => {
    seen.ensure = deps.ensure;
    seen.view = deps.view;
  });
  return null;
}

beforeEach(() => {
  seen.ensure = () => undefined;
  seen.view = EMPTY_REPO_DEPS;
  loadRepoTree.mockReset();
  loadRepoTree.mockResolvedValue({ paths: [], truncated: false });
  loadRepoFile.mockReset();
  loadEngine.mockReset();
  loadEngine.mockResolvedValue({
    matchExtractableManagers: () => ({
      files: [],
      managersConsidered: 3,
      customManagersConsidered: 0,
    }),
  });
});

it("re-fires discovery when the custom-manager key changes under an open tab", async () => {
  const view = render(<Harness customManagers={[]} />);
  const first = seen.ensure;
  await act(async () => {
    first();
  });
  expect(seen.view.status).toBe("ready");
  expect(loadRepoTree).toHaveBeenCalledTimes(1);

  // A run whose blocks differ walks a different repository: the report on
  // screen stops being the displayed view…
  view.rerender(<Harness customManagers={[{ customType: "regex" }]} />);
  await act(async () => undefined);
  expect(seen.view.status).toBe("idle");
  // …and the callback the shell's effect depends on moved with it, which is
  // the only thing that asks for the new walk.
  expect(seen.ensure).not.toBe(first);
  await act(async () => {
    seen.ensure();
  });
  expect(loadRepoTree).toHaveBeenCalledTimes(2);
  expect(seen.view.status).toBe("ready");
});

it("keeps ensure stable while the key does not move, so the doors never discover twice", async () => {
  const view = render(<Harness customManagers={[]} />);
  const first = seen.ensure;
  await act(async () => {
    first();
  });
  view.rerender(<Harness customManagers={[]} />);
  await act(async () => undefined);
  expect(seen.ensure).toBe(first);
  await act(async () => {
    seen.ensure();
  });
  expect(loadRepoTree).toHaveBeenCalledTimes(1);
});

const K8S: ManagerWalkConfig = {
  managers: { kubernetes: { managerFilePatterns: ["/k8s/.+\\.yaml$/"] } },
  enabledManagers: [],
};

it("hands the resolved manager config to the walk", async () => {
  const matchExtractableManagers = vi.fn(() => ({
    files: [],
    managersConsidered: 1,
    customManagersConsidered: 0,
  }));
  loadEngine.mockResolvedValue({ matchExtractableManagers });
  render(<Harness customManagers={[]} walkConfig={K8S} />);
  await act(async () => {
    seen.ensure();
  });
  expect(matchExtractableManagers).toHaveBeenCalledWith(
    [],
    expect.objectContaining({ managers: K8S.managers, enabledManagers: [] }),
  );
});

it("re-discovers when only the manager config changes", async () => {
  const view = render(<Harness customManagers={[]} walkConfig={K8S} />);
  const first = seen.ensure;
  await act(async () => {
    first();
  });
  view.rerender(
    <Harness
      customManagers={[]}
      walkConfig={{ ...K8S, managers: { kubernetes: { enabled: false } } }}
    />,
  );
  await act(async () => undefined);
  expect(seen.view.status).toBe("idle");
  expect(seen.ensure).not.toBe(first);
});

it("runs every built-in manager that claimed a file, each by name", async () => {
  loadRepoTree.mockResolvedValue({ paths: ["a/values.yaml"], truncated: false });
  loadRepoFile.mockResolvedValue("content");
  const extractDeps = vi.fn(async () => ({ ok: false, reason: "no-deps", message: "none" }));
  loadEngine.mockResolvedValue({
    matchExtractableManagers: () => ({
      files: [{ path: "a/values.yaml", managers: ["helm-values", "kubernetes", "custom.regex"] }],
      managersConsidered: 2,
      customManagersConsidered: 0,
    }),
    extractDeps,
    SUPERSEDES_MANAGERS: {},
  });
  render(<Harness customManagers={[]} />);
  await act(async () => {
    seen.ensure();
  });
  expect(extractDeps.mock.calls.map(([request]) => request)).toEqual([
    { fileName: "a/values.yaml", content: "content", manager: "helm-values" },
    { fileName: "a/values.yaml", content: "content", manager: "kubernetes" },
  ]);
});

function extracted(manager: string) {
  return {
    ok: true,
    file: { manager, fileName: "pyproject.toml", deps: [{ depName: "requests" }] },
  };
}

it("drops a superseded manager's rows when its superseder extracted the file", async () => {
  loadRepoTree.mockResolvedValue({ paths: ["pyproject.toml"], truncated: false });
  loadRepoFile.mockResolvedValue("content");
  loadEngine.mockResolvedValue({
    matchExtractableManagers: () => ({
      files: [{ path: "pyproject.toml", managers: ["pep621", "poetry"] }],
      managersConsidered: 2,
      customManagersConsidered: 0,
    }),
    extractDeps: async ({ manager }: { manager: string }) => extracted(manager),
    SUPERSEDES_MANAGERS: { poetry: ["pep621"] },
  });
  render(<Harness customManagers={[]} />);
  await act(async () => {
    seen.ensure();
  });
  expect(seen.view.deps.map((dep) => dep.manager)).toEqual(["poetry"]);
});

it("reads every file at the ref the tree walk resolved, under the walk's signal", async () => {
  loadRepoTree.mockResolvedValue({ paths: ["package.json"], truncated: false, ref: "main" });
  loadRepoFile.mockResolvedValue(null);
  loadEngine.mockResolvedValue({
    matchExtractableManagers: () => ({
      files: [{ path: "package.json", managers: ["npm"] }],
      managersConsidered: 1,
      customManagersConsidered: 0,
    }),
  });
  render(<Harness customManagers={[]} />);
  await act(async () => {
    seen.ensure();
  });
  const [[treeRequest]] = loadRepoTree.mock.calls as [[{ signal: AbortSignal }]];
  expect(loadRepoFile).toHaveBeenCalledWith(
    {
      platform: "github",
      repo: "acme/app",
      path: "package.json",
      ref: "main",
      signal: treeRequest.signal,
    },
    { suppressTokens: false },
  );
});

it("aborts the walk a newer discovery supersedes", async () => {
  loadRepoTree.mockReturnValueOnce(new Promise(() => undefined));
  const view = render(<Harness customManagers={[]} />);
  await act(async () => {
    seen.ensure();
  });
  const [[first]] = loadRepoTree.mock.calls as [[{ signal: AbortSignal }]];
  expect(first.signal.aborted).toBe(false);
  view.rerender(<Harness customManagers={[{ customType: "regex" }]} />);
  await act(async () => {
    seen.ensure();
  });
  expect(first.signal.aborted).toBe(true);
  expect(seen.view.status).toBe("ready");
});

it("reports a file the host failed to serve as unreadable and reads the others", async () => {
  const files = ["a/package.json", "b/package.json"].map((path) => ({ path, managers: ["npm"] }));
  loadEngine.mockResolvedValue({
    matchExtractableManagers: () => ({ files, managersConsidered: 1, customManagersConsidered: 0 }),
    extractDeps: () => Promise.resolve({ ok: false, reason: "no-deps", message: "" }),
    SUPERSEDES_MANAGERS: {},
  });
  loadRepoFile.mockImplementation(({ path }: { path: string }) =>
    path.startsWith("a/")
      ? Promise.reject(Object.assign(new Error("x"), { err: { statusCode: 502 } }))
      : Promise.resolve("{}"),
  );
  render(<Harness customManagers={[]} />);
  await act(async () => {
    seen.ensure();
  });
  expect(seen.view.status).toBe("ready");
  expect(seen.view.files.map(({ outcome }) => outcome)).toEqual(["unreadable", "no-deps"]);
});
