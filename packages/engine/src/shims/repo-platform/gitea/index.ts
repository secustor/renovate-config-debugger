import { isNumber, isString } from "../../../is";
import { ExternalHostError } from "../../renovate-internals";
import { decodeBase64, PLATFORM_ENDPOINTS } from "../../presets/host-transport";
import type { ListingRepoPlatform, RepoFileListing, RepoLocation } from "../types";
import { probe } from "../util";
import { giteaContentUrl, giteaRepoUrl, giteaTreeUrl } from "./url";

/** Page size (the hosts clamp it to 1000), and the page cap (50 000 entries)
 *  past which a listing that is still incomplete reports itself truncated. */
const TREE_PAGE_SIZE = 1000;
export const TREE_MAX_PAGES = 50;

type GiteaId = "gitea" | "forgejo";

async function defaultBranchOf(res: Response): Promise<string> {
  const body = (await res.json()) as { default_branch?: string };
  return body.default_branch ?? "main";
}

/**
 * Gitea's contents and tree APIs, which Forgejo serves unchanged. The tree's
 * own `truncated` flag is unreliable (Forgejo keeps it true on the last page),
 * so the walk ends on `total_count`, an empty page, or a page with nothing new.
 */
export function giteaLike(id: GiteaId, defaultEndpoint: string): ListingRepoPlatform {
  async function getDefaultBranch(
    { repo, endpoint }: RepoLocation,
    signal?: AbortSignal,
  ): Promise<string> {
    const res = await probe(id, giteaRepoUrl(endpoint, repo), endpoint, signal);
    if (!res.ok) {
      throw new ExternalHostError(
        new Error(`${id} repository ${repo} not found (HTTP ${res.status})`),
        id,
      );
    }
    return defaultBranchOf(res);
  }

  async function listFiles(
    location: RepoLocation,
    ref?: string,
    signal?: AbortSignal,
  ): Promise<RepoFileListing> {
    const { repo, endpoint } = location;
    const branch = ref ?? (await getDefaultBranch(location, signal));
    const seen = new Set<string>();
    const paths: string[] = [];
    for (let page = 1; page <= TREE_MAX_PAGES; page += 1) {
      signal?.throwIfAborted();
      const url = giteaTreeUrl(endpoint, repo, branch, page, TREE_PAGE_SIZE);
      const res = await probe(id, url, endpoint, signal);
      if (!res.ok) {
        throw new ExternalHostError(
          new Error(`${id} tree listing for ${repo} failed (HTTP ${res.status})`),
          id,
        );
      }
      const body = (await res.json()) as { tree?: unknown; total_count?: unknown };
      const entries = Array.isArray(body.tree) ? (body.tree as Record<string, unknown>[]) : [];
      let added = 0;
      for (const entry of entries) {
        if (!isString(entry.path) || seen.has(entry.path)) {
          continue;
        }
        seen.add(entry.path);
        added += 1;
        if (entry.type === "blob") {
          paths.push(entry.path);
        }
      }
      if (added === 0) {
        // An empty page ends the walk; a page of only repeats is a host ignoring `page`.
        return { paths, truncated: entries.length > 0, ref: branch };
      }
      if (isNumber(body.total_count) && seen.size >= body.total_count) {
        return { paths, truncated: false, ref: branch };
      }
    }
    return { paths, truncated: true, ref: branch };
  }

  return {
    id,
    defaultEndpoint,

    async getRawFile({ repo, endpoint }, path, ref, signal) {
      // Encoded whole rather than per segment, unlike the preset fetcher.
      const url = giteaContentUrl(endpoint, repo, encodeURIComponent(path), ref);
      const res = await probe(id, url, endpoint, signal);
      if (!res.ok) {
        return null;
      }
      const body = (await res.json()) as { type?: string; content?: string };
      if (body.type && body.type !== "file") {
        return null;
      }
      return body.content ? decodeBase64(body.content) : "";
    },
    // The tree rather than the contents root, which times out on large repositories.
    async canRead({ repo, endpoint }, ref, signal) {
      let branch = ref;
      if (branch === undefined) {
        const res = await probe(id, giteaRepoUrl(endpoint, repo), endpoint, signal);
        if (!res.ok) {
          return false;
        }
        branch = await defaultBranchOf(res);
      }
      const res = await probe(id, giteaTreeUrl(endpoint, repo, branch, 1, 1), endpoint, signal);
      return res.ok;
    },
    listFiles,
  };
}

export const gitea = giteaLike("gitea", PLATFORM_ENDPOINTS.gitea);
