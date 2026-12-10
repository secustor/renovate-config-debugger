/** GitLab's raw-file endpoint REQUIRES an explicit ref, hence the plain param. */
export function gitlabFileUrl(
  endpoint: string,
  repo: string,
  encodedPath: string,
  ref: string,
): string {
  return `${endpoint}projects/${encodeURIComponent(repo)}/repository/files/${encodedPath}/raw?ref=${encodeURIComponent(ref)}`;
}

/** The project itself — read for its `default_branch`. */
export function gitlabProjectUrl(endpoint: string, repo: string): string {
  return `${endpoint}projects/${encodeURIComponent(repo)}`;
}

/** The first page of the keyset-paginated recursive tree; later pages follow `Link`. */
export function gitlabTreeUrl(
  endpoint: string,
  repo: string,
  ref: string,
  perPage: number,
): string {
  return `${gitlabProjectUrl(endpoint, repo)}/repository/tree?recursive=true&pagination=keyset&per_page=${perPage}&ref=${encodeURIComponent(ref)}`;
}
