import { decodeBase64, giteaContentUrl, PLATFORM_ENDPOINTS } from "../../presets/host-transport";
import type { RepoPlatformModule } from "../types";
import { probe } from "../util";

/** Gitea's contents API, which Forgejo serves unchanged; no tree listing yet. */
export function giteaLike(id: "gitea" | "forgejo", defaultEndpoint: string): RepoPlatformModule {
  return {
    id,
    defaultEndpoint,

    async getRawFile({ repo, endpoint }, path, ref, signal) {
      // Encoded whole rather than per segment, unlike the preset fetcher; see
      // host-transport's builder note.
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
  };
}

export const gitea = giteaLike("gitea", PLATFORM_ENDPOINTS.gitea);
