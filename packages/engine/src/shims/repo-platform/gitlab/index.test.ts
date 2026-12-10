import { afterEach, describe, expect, it, vi } from "vitest";
import { gitlab, nextPageToken, TREE_MAX_PAGES } from ".";

const LOCATION = { repo: "org/app", endpoint: "https://gitlab.com/api/v4/" };
const TREE = "https://gitlab.com/api/v4/projects/org%2Fapp/repository/tree";

interface Entry {
  id: string;
  type: "blob" | "tree";
  path: string;
}

function blobs(prefix: string, count: number): Entry[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    type: "blob" as const,
    path: `${prefix}/${i}.txt`,
  }));
}

function link(token: string): string {
  return `<${TREE}?id=org%2Fapp&page=1&page_token=${encodeURIComponent(token)}&pagination=keyset&per_page=100&recursive=true&ref=main>; rel="next"`;
}

function page(entries: Entry[], next?: string): Response {
  return new Response(JSON.stringify(entries), {
    status: 200,
    headers: next === undefined ? {} : { link: link(next) },
  });
}

/** A fake tree endpoint: `pages[token]` answers that cursor; the project URL
 *  answers the default branch. Every requested URL is recorded. */
function serve(pages: Record<string, () => Response>) {
  const urls: string[] = [];
  const fetchMock = vi.fn((url: string) => {
    urls.push(url);
    if (url.endsWith("/projects/org%2Fapp")) {
      return Promise.resolve(new Response(JSON.stringify({ default_branch: "main" })));
    }
    const token = new URL(url).searchParams.get("page_token") ?? "";
    const answer = pages[token];
    return Promise.resolve(answer ? answer() : new Response("[]", { status: 404 }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    urls,
    treeCalls: () => urls.filter((url) => url.includes("/repository/tree")),
    projectCalls: () => urls.filter((url) => url.endsWith("/projects/org%2Fapp")),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("nextPageToken", () => {
  it("reads the rel=next cursor, decoded", () => {
    expect(nextPageToken(link("eyJmIjoiYSJ9="))).toBe("eyJmIjoiYSJ9=");
    expect(nextPageToken(`<${TREE}?page_token=x>; rel="prev", ${link("y")}`)).toBe("y");
  });

  it("is null without a next link", () => {
    expect(nextPageToken(null)).toBeNull();
    expect(nextPageToken(`<${TREE}?page_token=x>; rel="first"`)).toBeNull();
  });
});

describe("gitlab.listFiles", () => {
  it("follows the Link cursor, never an entry id, even when the last id repeats", async () => {
    // An empty `__init__.py` and `.gitkeep` share one blob id; the last entry
    // of page 1 is such a duplicate of an entry earlier on the page.
    const first = blobs("a", 100);
    first[99] = { id: "a5", type: "blob", path: "pkg/__init__.py" };
    const server = serve({
      "": () => page(first, "eyJmaWxlX25hbWUiOiJwa2cifQ=="),
      "eyJmaWxlX25hbWUiOiJwa2cifQ==": () => page(blobs("b", 3)),
      // What GitLab answers to a raw id: resume after its FIRST occurrence.
      a5: () => page(first.slice(6), "eyJmaWxlX25hbWUiOiJwa2cifQ=="),
    });

    const result = await gitlab.listFiles(LOCATION);

    expect(result).toEqual({
      paths: [...first, ...blobs("b", 3)].map((entry) => entry.path),
      truncated: false,
      ref: "main",
    });
    expect(server.treeCalls()).toEqual([
      `${TREE}?recursive=true&pagination=keyset&per_page=100&ref=main`,
      `${TREE}?recursive=true&pagination=keyset&per_page=100&ref=main&page_token=eyJmaWxlX25hbWUiOiJwa2cifQ%3D%3D`,
    ]);
    expect(server.urls.some((url) => url.includes("page_token=a5"))).toBe(false);
  });

  it("stops as soon as a server that ignores the cursor repeats a page", async () => {
    const same = blobs("a", 100);
    const server = serve({ "": () => page(same, "c1"), c1: () => page(same, "c2") });

    const result = await gitlab.listFiles(LOCATION, "main");

    expect(server.treeCalls()).toHaveLength(2);
    expect(result.paths).toEqual(same.map((entry) => entry.path));
    expect(result.truncated).toBe(true);
  });

  it("stops when the next cursor repeats an earlier one", async () => {
    const server = serve({
      "": () => page(blobs("a", 100), "c1"),
      c1: () => page(blobs("b", 100), "c1"),
    });

    const result = await gitlab.listFiles(LOCATION, "main");

    expect(server.treeCalls()).toHaveLength(2);
    expect(result.paths).toHaveLength(200);
    expect(result.truncated).toBe(true);
  });

  it("is complete at exactly the page cap of full pages when no next link follows", async () => {
    const pages: Record<string, () => Response> = {};
    for (let i = 0; i < TREE_MAX_PAGES; i += 1) {
      const next = i + 1 < TREE_MAX_PAGES ? `c${i + 1}` : undefined;
      pages[i === 0 ? "" : `c${i}`] = () => page(blobs(`p${i}`, 100), next);
    }
    const server = serve(pages);

    const result = await gitlab.listFiles(LOCATION, "main");

    expect(server.treeCalls()).toHaveLength(TREE_MAX_PAGES);
    expect(result.paths).toHaveLength(TREE_MAX_PAGES * 100);
    expect(result.truncated).toBe(false);
  });

  it("is truncated when the cap is reached while a next page still exists", async () => {
    const pages: Record<string, () => Response> = {};
    for (let i = 0; i <= TREE_MAX_PAGES; i += 1) {
      pages[i === 0 ? "" : `c${i}`] = () => page(blobs(`p${i}`, 100), `c${i + 1}`);
    }
    const server = serve(pages);

    const result = await gitlab.listFiles(LOCATION, "main");

    expect(server.treeCalls()).toHaveLength(TREE_MAX_PAGES);
    expect(result.truncated).toBe(true);
  });

  it("resolves the default branch once per walk and hands it back for the file reads", async () => {
    const server = serve({ "": () => page(blobs("a", 100), "c1"), c1: () => page(blobs("b", 2)) });

    const listing = await gitlab.listFiles(LOCATION);
    await gitlab.getRawFile(LOCATION, "a/0.txt", listing.ref);
    await gitlab.getRawFile(LOCATION, "b/1.txt", listing.ref);

    expect(listing.ref).toBe("main");
    expect(server.projectCalls()).toHaveLength(1);
  });

  it("stops paging once its signal aborts", async () => {
    const controller = new AbortController();
    const server = serve({
      "": () => {
        controller.abort();
        return page(blobs("a", 100), "c1");
      },
      c1: () => page(blobs("b", 2)),
    });

    await expect(gitlab.listFiles(LOCATION, "main", controller.signal)).rejects.toThrow("aborted");
    expect(server.treeCalls()).toHaveLength(1);
  });
});
