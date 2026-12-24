import { ExternalHostError } from "../renovate-internals";
import { type HostPlatform, authHeadersFor, hostFetch } from "../presets/host-transport";

/** One request through the shared transport; the platform id is the label the
 *  repo-access messages have always used. A 5xx throws: a host that failed to
 *  answer has not said the file is absent. */
export async function probe(
  platform: HostPlatform,
  url: string,
  endpoint: string,
  signal?: AbortSignal,
): Promise<Response> {
  const res = await hostFetch({
    platform,
    url,
    label: platform,
    shownEndpoint: endpoint,
    headers: authHeadersFor(platform, url),
    ...(signal ? { signal } : {}),
  });
  if (res.status >= 500) {
    throw new ExternalHostError(
      Object.assign(new Error(`${platform} failed to answer (HTTP ${res.status})`), {
        statusCode: res.status,
      }),
      platform,
    );
  }
  return res;
}
