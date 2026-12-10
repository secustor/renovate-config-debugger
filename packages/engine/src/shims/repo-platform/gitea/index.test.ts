import { afterEach, describe, expect, it, vi } from "vitest";
import { gitea, TREE_MAX_PAGES } from ".";
import { forgejo } from "../forgejo";

const LOCATION = { repo: "org/app", endpoint: "https://gitea.example/" };
const REPO = "https://gitea.example/api/v1/repos/org/app";
const PAGE = 1000;

interface Entry {
  type: "blob" | "tree";
  path: string;
}

function blobs(prefix: string, count: number): Entry[] {
  return Array.from({ length: count }, (_, i) => ({
    type: "blob" as const,
    path: `${prefix}/${i}`,
  }));
}

function page(tree: Entry[], total?: number): Response {
  return new Response(
    JSON.stringify({
      tree,
      truncated: true,
      ...(total === undefined ? {} : { total_count: total }),
    }),
  );
}

/** A fake host: `pages[n]` answers `?page=n`; the repo URL answers the default branch. */
function serve(pages: Record<number, () => Response>, base = REPO) {
  const urls: string[] = [];
  const fetchMock = vi.fn((url: string) => {
    urls.push(url);
    if (url === base) {
      return Promise.resolve(new Response(JSON.stringify({ default_branch: "trunk" })));
    }
    const answer = pages[Number(new URL(url).searchParams.get("page"))];
    return Promise.resolve(answer ? answer() : new Response("{}", { status: 404 }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    urls,
    treeCalls: () => urls.filter((url) => url.includes("/git/trees/")),
    repoCalls: () => urls.filter((url) => url === base),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("gitea.listFiles", () => {
  it("walks the pages until total_count is met, keeping blobs once", async () => {
    const first = blobs("a", PAGE);
    const second = [...blobs("b", 5), { type: "tree" as const, path: "b" }, first[0] as Entry];
    const server = serve({
      1: () => page(first, PAGE + 6),
      2: () => page(second, PAGE + 6),
    });

    const result = await gitea.listFiles(LOCATION);

    expect(result.paths).toEqual([...first, ...blobs("b", 5)].map((entry) => entry.path));
    expect(result).toMatchObject({ truncated: false, ref: "trunk" });
    expect(server.treeCalls()).toEqual([
      `${REPO}/git/trees/trunk?recursive=true&page=1&per_page=${PAGE}`,
      `${REPO}/git/trees/trunk?recursive=true&page=2&per_page=${PAGE}`,
    ]);
  });

  it("is complete after one page that meets total_count, however the host flags truncated", async () => {
    const server = serve({ 1: () => page(blobs("a", 3), 3) });

    const result = await gitea.listFiles(LOCATION, "main");

    expect(result).toEqual({
      paths: blobs("a", 3).map((e) => e.path),
      truncated: false,
      ref: "main",
    });
    expect(server.treeCalls()).toHaveLength(1);
    expect(server.repoCalls()).toHaveLength(0);
  });

  it("ends on an empty page when the host reports no total_count", async () => {
    const server = serve({ 1: () => page(blobs("a", PAGE)), 2: () => page([]) });

    const result = await gitea.listFiles(LOCATION, "main");

    expect(result.paths).toHaveLength(PAGE);
    expect(result.truncated).toBe(false);
    expect(server.treeCalls()).toHaveLength(2);
  });

  it("stops truncated when a host that ignores page repeats the first one", async () => {
    const same = blobs("a", PAGE);
    const server = serve({ 1: () => page(same, 5000), 2: () => page(same, 5000) });

    const result = await gitea.listFiles(LOCATION, "main");

    expect(server.treeCalls()).toHaveLength(2);
    expect(result.paths).toHaveLength(PAGE);
    expect(result.truncated).toBe(true);
  });

  it("is complete at exactly the page cap when total_count is met", async () => {
    const pages: Record<number, () => Response> = {};
    for (let i = 1; i <= TREE_MAX_PAGES; i += 1) {
      pages[i] = () => page(blobs(`p${i}`, PAGE), TREE_MAX_PAGES * PAGE);
    }
    const server = serve(pages);

    const result = await gitea.listFiles(LOCATION, "main");

    expect(server.treeCalls()).toHaveLength(TREE_MAX_PAGES);
    expect(result.truncated).toBe(false);
  });

  it("is truncated when the cap is reached with entries still pending", async () => {
    const pages: Record<number, () => Response> = {};
    for (let i = 1; i <= TREE_MAX_PAGES + 1; i += 1) {
      pages[i] = () => page(blobs(`p${i}`, PAGE), (TREE_MAX_PAGES + 1) * PAGE);
    }
    const server = serve(pages);

    const result = await gitea.listFiles(LOCATION, "main");

    expect(server.treeCalls()).toHaveLength(TREE_MAX_PAGES);
    expect(result.truncated).toBe(true);
  });

  it("resolves the default branch once per walk and hands it back for the file reads", async () => {
    const server = serve({
      1: () => page(blobs("a", PAGE), PAGE + 2),
      2: () => page(blobs("b", 2), PAGE + 2),
    });

    const listing = await gitea.listFiles(LOCATION);

    expect(listing.ref).toBe("trunk");
    expect(server.repoCalls()).toHaveLength(1);
    expect(server.treeCalls().every((url) => url.includes("/trees/trunk?"))).toBe(true);
  });

  it("stops paging once its signal aborts", async () => {
    const controller = new AbortController();
    const server = serve({
      1: () => {
        controller.abort();
        return page(blobs("a", PAGE), 5000);
      },
      2: () => page(blobs("b", 2)),
    });

    await expect(gitea.listFiles(LOCATION, "main", controller.signal)).rejects.toThrow("aborted");
    expect(server.treeCalls()).toHaveLength(1);
  });

  it("throws on a refused listing and on a missing repository", async () => {
    serve({ 1: () => new Response("{}", { status: 500 }) });
    await expect(gitea.listFiles(LOCATION, "main")).rejects.toThrow("external-host-error");

    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))),
    );
    await expect(gitea.listFiles(LOCATION)).rejects.toThrow("external-host-error");
  });
});

describe("forgejo.listFiles", () => {
  it("lists through its own endpoint and platform id", async () => {
    const endpoint = "https://codeberg.example/";
    const base = "https://codeberg.example/api/v1/repos/org/app";
    const server = serve({ 1: () => page(blobs("a", 2), 2) }, base);

    const result = await forgejo.listFiles({ repo: "org/app", endpoint });

    expect(forgejo.id).toBe("forgejo");
    expect(forgejo.defaultEndpoint).toBe("https://codeberg.org/");
    expect(result).toMatchObject({ paths: ["a/0", "a/1"], ref: "trunk" });
    expect(server.urls.every((url) => url.startsWith(base))).toBe(true);
  });
});
