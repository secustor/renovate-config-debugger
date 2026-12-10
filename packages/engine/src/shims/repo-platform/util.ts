import { type HostPlatform, authHeadersFor, hostFetch } from "../presets/host-transport";

/** One request through the shared transport; the platform id is the label the
 *  repo-access messages have always used. */
export function probe(
  platform: HostPlatform,
  url: string,
  endpoint: string,
  signal?: AbortSignal,
): Promise<Response> {
  return hostFetch({
    platform,
    url,
    label: platform,
    shownEndpoint: endpoint,
    headers: authHeadersFor(platform, url),
    ...(signal ? { signal } : {}),
  });
}
