import { isString } from "../../../is";
import { ExternalHostError } from "../../renovate-internals";
import { PLATFORM_ENDPOINTS } from "../../presets/host-transport";
import type { ListingRepoPlatform, RepoFileListing, RepoLocation } from "../types";
import { probe } from "../util";
import { gitlabFileUrl, gitlabProjectUrl, gitlabTreeUrl } from "./url";

/** Keyset page size, and the page cap (10 000 entries) past which a listing
 *  that still has a next page reports itself truncated. */
const TREE_PAGE_SIZE = 100;
export const TREE_MAX_PAGES = 100;

async function getDefaultBranch(
  { repo, endpoint }: RepoLocation,
  signal?: AbortSignal,
): Promise<string> {
  const res = await probe("gitlab", gitlabProjectUrl(endpoint, repo), endpoint, signal);
  if (!res.ok) {
    // A missing project aborts: there is no point reading files under it.
    throw new ExternalHostError(
      new Error(`GitLab project ${repo} not found (HTTP ${res.status})`),
      "gitlab",
    );
  }
  const body = (await res.json()) as { default_branch?: string };
  return body.default_branch ?? "master";
}

/** The `page_token` of the `rel="next"` link. GitLab's keyset cursor is opaque
 *  (`{file_name, tree_oid}`); an entry's own `id` is not one, since ids repeat. */
export function nextPageToken(link: string | null): string | null {
  const next = link?.split(",").find((part) => /;\s*rel="?next"?/.test(part));
  const token = next?.match(/<[^>]*[?&]page_token=([^&>]*)/)?.[1];
  return token === undefined ? null : decodeURIComponent(token);
}

/**
 * `GET /projects/:id/repository/tree?recursive=true`, keyset-paged by the Link
 * header. Offset paging answers 404 past page 1 of a recursive listing. A page
 * without a next link ends the walk complete; the page cap with a next link
 * still pending, a repeated token or a page that adds no new entry ends it
 * truncated, since what was read is still a valid partial listing.
 */
async function listFiles(
  location: RepoLocation,
  ref?: string,
  signal?: AbortSignal,
): Promise<RepoFileListing> {
  const { repo, endpoint } = location;
  const branch = ref ?? (await getDefaultBranch(location, signal));
  const base = gitlabTreeUrl(endpoint, repo, branch, TREE_PAGE_SIZE);
  const seen = new Set<string>();
  const tokens = new Set<string>();
  const paths: string[] = [];
  let token: string | null = null;
  for (let page = 0; page < TREE_MAX_PAGES; page += 1) {
    signal?.throwIfAborted();
    const url = token === null ? base : `${base}&page_token=${encodeURIComponent(token)}`;
    const res = await probe("gitlab", url, endpoint, signal);
    if (!res.ok) {
      throw new ExternalHostError(
        new Error(`GitLab tree listing for ${repo} failed (HTTP ${res.status})`),
        "gitlab",
      );
    }
    const body: unknown = await res.json();
    let added = 0;
    for (const entry of Array.isArray(body) ? (body as Record<string, unknown>[]) : []) {
      if (!isString(entry.path) || seen.has(entry.path)) {
        continue;
      }
      seen.add(entry.path);
      added += 1;
      if (entry.type === "blob") {
        paths.push(entry.path);
      }
    }
    token = nextPageToken(res.headers.get("link"));
    if (token === null) {
      return { paths, truncated: false, ref: branch };
    }
    if (added === 0 || tokens.has(token)) {
      break;
    }
    tokens.add(token);
  }
  return { paths, truncated: true, ref: branch };
}

export const gitlab: ListingRepoPlatform = {
  id: "gitlab",
  defaultEndpoint: PLATFORM_ENDPOINTS.gitlab,

  async getRawFile(location, path, ref, signal) {
    const { repo, endpoint } = location;
    const branch = ref ?? (await getDefaultBranch(location, signal));
    const url = gitlabFileUrl(endpoint, repo, encodeURIComponent(path), branch);
    const res = await probe("gitlab", url, endpoint, signal);
    return res.ok ? res.text() : null;
  },
  async canRead(location, ref, signal) {
    const { repo, endpoint } = location;
    const branch = ref ?? (await getDefaultBranch(location, signal));
    const res = await probe("gitlab", gitlabTreeUrl(endpoint, repo, branch, 1), endpoint, signal);
    return res.ok;
  },
  getDefaultBranch,
  listFiles,
};
