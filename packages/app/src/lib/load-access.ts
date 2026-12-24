import type { RepoPlatform } from "@renovate-config-debugger/engine";
import type { CustomHostRule } from "@/lib/custom-host-rules";
import { HOST_TOKENS, isFetchablePlatform, platformForHost } from "@/data/host-tokens";
import { defaultEndpointFor } from "@/data/platform-endpoints";
import { isValidEndpoint, isValidRepoHost } from "@/lib/input-schemas";
import { parseRepoReference } from "@/lib/repo-reference";
import {
  resolveEffectivePlatformContext,
  type RunPlatformContext,
  type UntrustedEndpointGuard,
  untrustedEndpointsFor,
  untrustedGuardForPolicy,
} from "@/lib/share";

/**
 * Which server a pasted reference is loaded from, and whether the user has
 * agreed to use their credentials there. Pure, so the form that asks and the
 * load that acts read the same answer.
 */

/** Where a reference points. `platform` is null while the form still has to ask
 *  what software an unknown host runs. */
export interface LoadHost {
  /** `context`: a bare `owner/repo`, on the platform context in force.
   *  `known`: one of the public hosts. `custom`: any other host. */
  origin: "context" | "known" | "custom";
  host: string;
  platform: RepoPlatform | null;
  endpoint: string;
}

/** The user's answers for an unknown host; they apply to that host only. */
export interface HostEdit {
  host: string;
  platform?: RepoPlatform;
  endpoint?: string;
}

/** The host part of an endpoint, or "" when it is not a URL. */
export function endpointHost(endpoint: string): string {
  return URL.canParse(endpoint) ? new URL(endpoint).host : "";
}

const API_PATHS: Record<RepoPlatform, string> = {
  github: "/api/v3",
  gitlab: "/api/v4",
  gitea: "",
  forgejo: "",
};

function guessPlatform(host: string): RepoPlatform | null {
  return HOST_TOKENS.find(({ id }) => host.toLowerCase().includes(id))?.id ?? null;
}

export function resolveLoadHost(
  reference: string,
  context: { platform: string; endpoint: string },
  edit: HostEdit | null,
): LoadHost | null {
  const parsed = parseRepoReference(reference);
  if (parsed === null) {
    return null;
  }
  const { host } = parsed;
  const contextPlatform = isFetchablePlatform(context.platform) ? context.platform : null;
  const contextHost = endpointHost(context.endpoint);
  if (host === null) {
    return contextPlatform === null
      ? null
      : {
          origin: "context",
          // A cleared endpoint field means the platform's default.
          host: usesPlatformToken(contextPlatform, context.endpoint)
            ? (HOST_TOKENS.find(({ id }) => id === contextPlatform)?.host ?? contextHost)
            : contextHost,
          platform: contextPlatform,
          endpoint: context.endpoint,
        };
  }
  if (!isValidRepoHost(host)) {
    return null;
  }
  const known = platformForHost(host);
  if (known !== undefined) {
    return { origin: "known", host, platform: known, endpoint: defaultEndpointFor(known) ?? "" };
  }
  const answers = edit?.host === host ? edit : null;
  const inForce = contextHost === host ? contextPlatform : null;
  const platform = answers?.platform ?? inForce ?? guessPlatform(host);
  const suggested =
    platform === null
      ? ""
      : platform === inForce
        ? context.endpoint
        : `https://${host}${API_PATHS[platform]}`;
  return { origin: "custom", host, platform, endpoint: answers?.endpoint ?? suggested };
}

/** Whether `endpoint` is where the platform's own token row applies, rather
 *  than a rule for one host. */
export function usesPlatformToken(platform: RepoPlatform, endpoint: string): boolean {
  return endpoint === "" || endpoint === defaultEndpointFor(platform);
}

/** A stored rule the engine would resolve for this endpoint as this platform. */
export function hasTokenRule(
  rules: readonly CustomHostRule[],
  platform: RepoPlatform,
  endpoint: string,
): boolean {
  const host = endpointHost(endpoint);
  return rules.some(
    (rule) =>
      (rule.host === host || host.endsWith(`.${rule.host}`)) &&
      (rule.hostType === platform || rule.hostType === "any"),
  );
}

/** Why a custom host cannot be loaded from yet, or null. The form asks nothing
 *  about the other origins; an endpoint typed under Advanced has its own gate. */
export function loadHostProblem(target: LoadHost): string | null {
  if (target.origin !== "custom") {
    return null;
  }
  if (target.platform === null) {
    return `Choose what ${target.host} runs, below the address, to load from it.`;
  }
  if (!isValidEndpoint(target.endpoint) || target.endpoint === "") {
    return `Enter the API address of ${target.host}, starting with https://, to load from it.`;
  }
  return null;
}

/** `repo` without the path its server is installed under, which a pasted web
 *  address repeats: `git.example/gitlab/group/app` is `group/app` there. */
export function repoOnServer(repo: string, endpoint: string): string {
  const path = URL.canParse(endpoint) ? new URL(endpoint).pathname : "";
  const base = path.replace(/\/(?:api\/v\d+\/?)?$/, "").slice(1);
  const rest = repo.slice(base.length + 1);
  return base !== "" && repo.startsWith(`${base}/`) && rest.includes("/") ? rest : repo;
}

function sameOrigin(a: string, b: string): boolean {
  return URL.canParse(a) && URL.canParse(b) && new URL(a).origin === new URL(b).origin;
}

/**
 * The untrusted-endpoint guard a load leaves behind. Credentials may go to a
 * host only after the user agreed to that host, so a load that replaces the
 * platform context re-derives the guard.
 */
export function guardAfterLoad({
  standing,
  context,
  replacesContext,
  confirmedEndpoint,
}: {
  standing: UntrustedEndpointGuard | null;
  /** What the run that follows is given. */
  context: RunPlatformContext & { endpoint: string };
  replacesContext: boolean;
  /** The endpoint the user agreed to use credentials with, or null. */
  confirmedEndpoint: string | null;
}): UntrustedEndpointGuard | null {
  if (!replacesContext) {
    return standing;
  }
  // A link's global config may use the agreed server as another platform. Which
  // token is sent depends on the platform too: under another one, the
  // agreed server would get the token of that platform's public host.
  const effective = resolveEffectivePlatformContext(context);
  const confirmed = (url: string) =>
    confirmedEndpoint !== null &&
    sameOrigin(url, confirmedEndpoint) &&
    !(
      standing !== null &&
      effective.platform !== context.platform &&
      sameOrigin(url, effective.endpoint)
    );
  const untrusted = untrustedEndpointsFor(context).filter(
    (url) =>
      !confirmed(url) &&
      // A hand-written global config is the user's own word for its endpoint.
      (standing !== null || url === context.endpoint),
  );
  const next = untrustedGuardForPolicy({
    endpoint: untrusted[0] ?? context.endpoint,
    untrustedEndpoints: untrusted,
  });
  if (next === null) {
    return null;
  }
  // The banner is for hosts the user has not seen yet. A host they are loading
  // from by hand needs only the standing reminder beside Run.
  const seen = (url: string) =>
    sameOrigin(url, context.endpoint) ||
    (standing !== null && standing.acknowledged && standing.endpoints.includes(url));
  return { ...next, acknowledged: next.endpoints.every(seen) };
}
