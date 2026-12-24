import { isString } from "../../../is";
import { ExternalHostError } from "../../renovate-internals";
import { PLATFORM_ENDPOINTS } from "../../presets/host-transport";
import { encodePathSegments } from "../../url-path";
import type { ListingRepoPlatform } from "../types";
import { probe } from "../util";
import { githubContentUrl, githubTreeUrl } from "./url";

export const github: ListingRepoPlatform = {
  id: "github",
  defaultEndpoint: PLATFORM_ENDPOINTS.github,

  async getRawFile({ repo, endpoint }, path, ref, signal) {
    const url = githubContentUrl(endpoint, repo, encodePathSegments(path), ref);
    const res = await probe("github", url, endpoint, signal);
    return res.ok ? res.text() : null;
  },

  async canRead({ repo, endpoint }, ref, signal) {
    const res = await probe("github", githubContentUrl(endpoint, repo, "", ref), endpoint, signal);
    return res.ok;
  },

  /** One `git/trees?recursive=1` request; GitHub flags a tree it truncated itself. */
  async listFiles({ repo, endpoint }, ref, signal) {
    const url = githubTreeUrl(endpoint, repo, ref || "HEAD");
    const res = await probe("github", url, endpoint, signal);
    if (!res.ok) {
      throw new ExternalHostError(
        new Error(`GitHub tree listing for ${repo} failed (HTTP ${res.status})`),
        "github",
      );
    }
    const body = (await res.json()) as { tree?: unknown; truncated?: boolean };
    const paths: string[] = [];
    if (Array.isArray(body.tree)) {
      for (const entry of body.tree as unknown[]) {
        const e = entry as Record<string, unknown>;
        if (e.type === "blob" && isString(e.path)) {
          paths.push(e.path);
        }
      }
    }
    return { paths, truncated: body.truncated === true, ...(ref ? { ref } : {}) };
  },
};
