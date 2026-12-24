import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { UntrustedEndpointGuard } from "@/lib/share";
import type { RunInputs } from "@/lib/run-inputs";
import { resolveLoadHost } from "@/lib/load-access";
import type { LoadedRepo } from "@/types/repo";
import { type RepoLoadHost, useRepoLoad } from "./use-repo-load";

/**
 * Security 2026-09-01: a load from a KNOWN host used to end a share link's
 * untrusted-endpoint guard outright, on the premise that the host's shipped
 * default replaces the platform context. It does not replace the 008 global
 * layer, which is still in the editor and still WINS the engine's resolution —
 * so the run that followed reached the attacker's endpoint with every
 * credential attached. These drive the real hook against a stubbed fetch.
 */

const UNTRUSTED = "https://evil.example/api/v3/";

vi.mock("@/platform/run", () => ({
  loadRepoConfig: vi.fn(() => Promise.resolve({ fileName: "renovate.json", content: "{}" })),
  loadRepoFile: vi.fn(() => Promise.resolve(null)),
  extractPackageJsonConfig: vi.fn(() => Promise.resolve(null)),
}));

const { loadRepoConfig } = await import("@/platform/run");

/** What a link naming {@link UNTRUSTED} left standing. */
function standingGuard(): UntrustedEndpointGuard {
  return { endpoints: [UNTRUSTED], host: UNTRUSTED, acknowledged: false };
}

interface Recorded {
  guards: (UntrustedEndpointGuard | null)[];
  runs: { inputs: RunInputs; suppressTokens: boolean }[];
  loaded: LoadedRepo[];
  inherited: { suppressTokens: boolean }[];
}

let recorded: Recorded;

/** The form's answers: which endpoint is agreed to. */
function fakeAccess({ confirmed = null }: { confirmed?: string | null }): RepoLoadHost["access"] {
  return {
    resolve: (reference) =>
      resolveLoadHost(reference, { platform: "github", endpoint: "https://api.github.com" }, null),
    confirmedEndpoint: () => confirmed,
    commitToken: () => null,
  };
}

function makeHost(
  overrides: Partial<RepoLoadHost>,
  guard: UntrustedEndpointGuard | null,
): RepoLoadHost {
  const guardRef: { current: UntrustedEndpointGuard | null } = { current: guard };
  return {
    platform: "github",
    endpoint: "https://api.github.com",
    applyPlatformContext: () => {},
    loadConfigText: () => {},
    setFileName: () => {},
    setNotice: () => {},
    setFatal: () => {},
    blockedByLayerErrors: () => false,
    applyUntrustedGuard: (next) => {
      guardRef.current = next;
      recorded.guards.push(next);
    },
    untrustedGuardRef: guardRef,
    onRun: (inputs, opts) => {
      recorded.runs.push({ inputs, suppressTokens: opts.suppressTokens });
      return Promise.resolve(null);
    },
    globalConfig: undefined,
    platformOverride: false,
    repoInput: "github.com/owner/repo",
    resolveInheritedConfig: (args) => {
      recorded.inherited.push({ suppressTokens: args.suppressTokens });
      return Promise.resolve(undefined);
    },
    access: fakeAccess({}),
    oauthConfigured: false,
    onRepoLoaded: (repo) => {
      recorded.loaded.push(repo);
    },
    ...overrides,
  };
}

async function loadFrom(
  overrides: Partial<RepoLoadHost>,
  guard: UntrustedEndpointGuard | null = standingGuard(),
): Promise<void> {
  const { result } = renderHook(() => useRepoLoad(makeHost(overrides, guard)));
  await act(async () => {
    await result.current.onLoadRepo();
  });
}

beforeEach(() => {
  recorded = { guards: [], runs: [], loaded: [], inherited: [] };
  vi.mocked(loadRepoConfig).mockClear();
});

describe("a repo load under a standing untrusted-endpoint guard", () => {
  test("keeps the guard, and every credential withheld, while the global layer still names the host", async () => {
    await loadFrom({ globalConfig: { endpoint: UNTRUSTED } });

    expect(recorded.guards.at(-1)).toEqual(standingGuard());
    expect(vi.mocked(loadRepoConfig).mock.calls[0]?.[1]).toEqual({ suppressTokens: true });
    expect(recorded.inherited).toEqual([{ suppressTokens: true }]);
    expect(recorded.runs.at(-1)?.suppressTokens).toBe(true);
    expect(recorded.loaded.at(-1)?.suppressTokens).toBe(true);
  });

  test("an overridden global layer is still in force for the NEXT run, so it still suppresses", async () => {
    await loadFrom({ globalConfig: { endpoint: UNTRUSTED }, platformOverride: true });

    expect(recorded.guards.at(-1)).not.toBeNull();
    expect(recorded.runs.at(-1)?.suppressTokens).toBe(true);
  });

  test("names the endpoint still in force, not the stale one the link parked", async () => {
    await loadFrom({ globalConfig: { endpoint: "https://other.example/" } });

    expect(recorded.guards.at(-1)).toEqual({
      endpoints: ["https://other.example/"],
      host: "https://other.example/",
      acknowledged: false,
    });
  });

  test("an acknowledged guard is not re-raised — the load introduces no new host", async () => {
    await loadFrom(
      { globalConfig: { endpoint: UNTRUSTED } },
      {
        ...standingGuard(),
        acknowledged: true,
      },
    );

    expect(recorded.guards.at(-1)?.acknowledged).toBe(true);
    expect(recorded.runs.at(-1)?.suppressTokens).toBe(true);
  });

  test("an acknowledged guard IS re-raised for a host it never named", async () => {
    await loadFrom(
      { globalConfig: { endpoint: "https://other.example/" } },
      {
        ...standingGuard(),
        acknowledged: true,
      },
    );

    expect(recorded.guards.at(-1)?.acknowledged).toBe(false);
  });

  test("a failed load leaves the guard standing — the link's endpoint is still live", async () => {
    vi.mocked(loadRepoConfig).mockRejectedValueOnce(
      Object.assign(new Error("not found"), { name: "RepoConfigNotFoundError", probed: ["a"] }),
    );

    await loadFrom({});

    expect(recorded.guards).toEqual([]);
    expect(recorded.runs).toEqual([]);
  });

  test("ends the guard once nothing untrusted survives the load", async () => {
    await loadFrom({});

    expect(recorded.guards.at(-1)).toBeNull();
    expect(vi.mocked(loadRepoConfig).mock.calls[0]?.[1]).toEqual({ suppressTokens: false });
    expect(recorded.runs.at(-1)?.suppressTokens).toBe(false);
    expect(recorded.loaded.at(-1)?.suppressTokens).toBe(false);
  });

  test("a bare owner/repo load stays suppressed, as it always has", async () => {
    await loadFrom({ repoInput: "owner/repo", platform: "github", endpoint: UNTRUSTED });

    expect(recorded.runs.at(-1)?.suppressTokens).toBe(true);
  });
});

describe("a repository without a Renovate config", () => {
  test("loads as an empty config and stays connected for its dependencies", async () => {
    vi.mocked(loadRepoConfig).mockResolvedValueOnce(null);
    const loadConfigText = vi.fn();
    const setNotice = vi.fn();
    const globalConfig = { labels: ["deps"] };

    await loadFrom({ repoInput: "gitlab.com/group/app", loadConfigText, setNotice, globalConfig });

    expect(loadConfigText).toHaveBeenCalledWith("{}");
    expect(setNotice).toHaveBeenLastCalledWith(
      "No Renovate config in group/app, so it was loaded with an empty one ({}).",
    );
    expect(recorded.loaded.at(-1)).toMatchObject({ platform: "gitlab", repo: "group/app" });
    expect(recorded.runs.at(-1)?.inputs).toMatchObject({
      fileName: "renovate.json",
      content: "{}",
      globalConfig,
    });
  });

  test("one that cannot be read fails, asking for access", async () => {
    vi.mocked(loadRepoConfig).mockRejectedValueOnce(
      Object.assign(new Error("not found"), { name: "RepoConfigNotFoundError" }),
    );
    const setFatal = vi.fn();

    await loadFrom({ setFatal });

    expect(setFatal).toHaveBeenLastCalledWith(expect.stringContaining("Could not read owner/repo"));
    expect(recorded.loaded).toEqual([]);
    expect(recorded.runs).toEqual([]);
  });
});

const CORP = "https://gitlab.corp.example/api/v4";

describe("a repository on a server the app does not know", () => {
  test("is loaded without credentials until the user gives one for that server", async () => {
    const applyPlatformContext = vi.fn();
    await loadFrom({ repoInput: "gitlab.corp.example/group/app", applyPlatformContext }, null);

    expect(vi.mocked(loadRepoConfig).mock.calls[0]).toEqual([
      expect.objectContaining({ platform: "gitlab", repo: "group/app", endpoint: CORP }),
      { suppressTokens: true },
    ]);
    expect(recorded.guards.at(-1)).toEqual({ endpoints: [CORP], host: CORP, acknowledged: true });
    expect(recorded.runs.at(-1)?.suppressTokens).toBe(true);
    // A remembered endpoint would outlive the guard, and the token below.
    expect(applyPlatformContext).toHaveBeenCalledWith("gitlab", CORP, { persist: false });
  });

  test("uses the credential given for it", async () => {
    const access = fakeAccess({ confirmed: CORP });
    const applyPlatformContext = vi.fn();
    await loadFrom(
      { repoInput: "gitlab.corp.example/group/app", access, applyPlatformContext },
      null,
    );
    expect(applyPlatformContext).toHaveBeenCalledWith("gitlab", CORP, { persist: false });

    expect(vi.mocked(loadRepoConfig).mock.calls[0]?.[1]).toEqual({ suppressTokens: false });
    expect(recorded.guards).toEqual([]);
    expect(recorded.runs.at(-1)?.suppressTokens).toBe(false);
  });

  test("is addressed without the path the server is installed under", async () => {
    const endpoint = "https://git.corp.example/gitlab/api/v4";
    const access = {
      ...fakeAccess({}),
      resolve: (reference: string) =>
        resolveLoadHost(reference, { platform: "gitlab", endpoint }, null),
    };
    await loadFrom({ repoInput: "https://git.corp.example/gitlab/group/app", access }, null);

    expect(vi.mocked(loadRepoConfig).mock.calls[0]?.[0]).toMatchObject({
      repo: "group/app",
      endpoint,
    });
    expect(recorded.loaded.at(-1)).toMatchObject({ repo: "group/app" });
  });

  test("asks what an unrecognizable server runs", async () => {
    const setNotice = vi.fn();
    await loadFrom({ repoInput: "code.corp.example/group/app", setNotice }, null);

    expect(setNotice).toHaveBeenLastCalledWith(
      expect.stringContaining("Choose what code.corp.example runs"),
    );
    expect(loadRepoConfig).not.toHaveBeenCalled();
  });
});
