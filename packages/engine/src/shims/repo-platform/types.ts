/**
 * The per-host repository access interface, modelled on Renovate's
 * `lib/modules/platform/`: one module per platform under this directory, one
 * registry (`./index.ts`) that dispatches by platform id.
 */
import type { HostPlatform } from "../presets/host-transport";

/** A repository on one host; `endpoint` is the API root, trailing slash included. */
export interface RepoLocation {
  repo: string;
  endpoint: string;
}

export interface RepoFileListing {
  /** Every blob path in the tree, in API order, each once. */
  paths: string[];
  /** The listing stopped before the host said it was complete. */
  truncated: boolean;
  /** The ref the listing read; file fetches pass it on instead of re-resolving it. */
  ref?: string;
}

export interface RepoPlatformModule {
  readonly id: HostPlatform;
  readonly defaultEndpoint: string;
  /** One file's raw text, or null when it is absent. Refused requests throw. */
  getRawFile(
    location: RepoLocation,
    path: string,
    ref?: string,
    signal?: AbortSignal,
  ): Promise<string | null>;
  /** Only where a refless read is impossible (GitLab's raw endpoint needs a ref). */
  getDefaultBranch?(location: RepoLocation, signal?: AbortSignal): Promise<string>;
  /** Whether the repository's files are readable at `ref` (default branch without
   *  one). A 404 alone cannot say: a host answers it for a private repo too. */
  canRead(location: RepoLocation, ref?: string, signal?: AbortSignal): Promise<boolean>;
  /** A recursive listing of the repository's files; absent where none is implemented. */
  listFiles?(location: RepoLocation, ref?: string, signal?: AbortSignal): Promise<RepoFileListing>;
}

/** A platform module whose tree walk is implemented. */
export type ListingRepoPlatform = RepoPlatformModule &
  Required<Pick<RepoPlatformModule, "listFiles">>;
