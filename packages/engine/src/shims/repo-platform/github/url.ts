import { encodePathSegments, refQuery } from "../../url-path";

/**
 * The contents-API URL. `encodedPath` arrives already encoded: the preset
 * fetchers encode per segment, the repo-config probe may encode differently.
 * `repo` is config-supplied, so it is encoded per segment (refusing `.`/`..`).
 */
export function githubContentUrl(
  endpoint: string,
  repo: string,
  encodedPath: string,
  ref?: string,
): string {
  return `${endpoint}repos/${encodePathSegments(repo)}/contents/${encodedPath}${refQuery(ref)}`;
}

/** The recursive tree of `ref` in one request. */
export function githubTreeUrl(endpoint: string, repo: string, ref: string): string {
  return `${endpoint}repos/${encodePathSegments(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`;
}
