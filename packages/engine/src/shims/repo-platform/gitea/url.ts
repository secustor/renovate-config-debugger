import { encodePathSegments, refQuery } from "../../url-path";

/** Shared by Gitea and Forgejo; `encodedPath` arrives already encoded. */
export function giteaContentUrl(
  endpoint: string,
  repo: string,
  encodedPath: string,
  ref?: string,
): string {
  return `${endpoint}api/v1/repos/${encodePathSegments(repo)}/contents/${encodedPath}${refQuery(ref)}`;
}

/** The repository itself — read for its `default_branch`. */
export function giteaRepoUrl(endpoint: string, repo: string): string {
  return `${endpoint}api/v1/repos/${encodePathSegments(repo)}`;
}

/** One page of the recursive tree; the API accepts a branch name for `{sha}`. */
export function giteaTreeUrl(
  endpoint: string,
  repo: string,
  ref: string,
  page: number,
  perPage: number,
): string {
  return `${giteaRepoUrl(endpoint, repo)}/git/trees/${encodeURIComponent(ref)}?recursive=true&page=${page}&per_page=${perPage}`;
}
