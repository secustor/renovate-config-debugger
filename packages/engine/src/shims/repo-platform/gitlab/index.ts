import { isString } from "../../../is";
import { ExternalHostError } from "../../renovate-internals";
import { gitlabFileUrl, gitlabProjectUrl, PLATFORM_ENDPOINTS } from "../../presets/host-transport";
import type { ListingRepoPlatform, RepoFileListing, RepoLocation } from "../types";
import { probe } from "../util";

/** Keyset page size, and the page cap (10 000 entries) past which the
 *  listing reports itself truncated. */
const TREE_PAGE_SIZE = 100;
const TREE_MAX_PAGES = 100;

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

/** GitLab: `GET /projects/:id/repository/tree?recursive=true`, KEYSET-paged.
 *  Offset paging (`page=N`) answers 404 past the first page of a recursive
 *  listing on real projects. Keyset takes the last entry's `id` as the next
 *  `page_token` — derived from the body, so no response header has to be
 *  CORS-exposed. A short page ends the listing. */
async function listFiles(
  location: RepoLocation,
  ref?: string,
  signal?: AbortSignal,
): Promise<RepoFileListing> {
  const { repo, endpoint } = location;
  const branch = ref ?? (await getDefaultBranch(location, signal));
  const base = `${gitlabProjectUrl(endpoint, repo)}/repository/tree?recursive=true&pagination=keyset&per_page=${TREE_PAGE_SIZE}&ref=${encodeURIComponent(branch)}`;
  const paths: string[] = [];
  let pageToken: string | undefined;
  for (let page = 1; page <= TREE_MAX_PAGES; page += 1) {
    const url =
      pageToken === undefined ? base : `${base}&page_token=${encodeURIComponent(pageToken)}`;
    const res = await probe("gitlab", url, endpoint, signal);
    if (!res.ok) {
      throw new ExternalHostError(
        new Error(`GitLab tree listing for ${repo} failed (HTTP ${res.status})`),
        "gitlab",
      );
    }
    const body: unknown = await res.json();
    const entries = Array.isArray(body) ? (body as Record<string, unknown>[]) : [];
    for (const e of entries) {
      if (e.type === "blob" && isString(e.path)) {
        paths.push(e.path);
      }
    }
    const lastId = entries.at(-1)?.id;
    if (entries.length < TREE_PAGE_SIZE || !isString(lastId)) {
      return { paths, truncated: false };
    }
    pageToken = lastId;
  }
  return { paths, truncated: true };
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
  getDefaultBranch,
  listFiles,
};
