import { useState } from "react";
import type { CustomHostRules, HostTokenField } from "@/hooks/use-host-tokens";
import { defaultEndpointFor } from "@/data/platform-endpoints";
import { isValidHost, isValidToken } from "@/lib/input-schemas";
import {
  endpointHost,
  hasTokenRule,
  type HostEdit,
  type LoadHost,
  resolveLoadHost,
  usesPlatformToken,
} from "@/lib/load-access";
import type { LoadAccessView } from "@/types/repo";

/**
 * The load form's questions about access: which server the reference is on,
 * and a token for it.
 */
export interface LoadAccess {
  view: LoadAccessView;
  resolve: (reference: string) => LoadHost | null;
  /** The endpoint this load may use credentials with, or null. */
  confirmedEndpoint: (target: LoadHost) => string | null;
  /** Stores the typed token for the target's server. A string is a problem. */
  commitToken: (target: LoadHost) => string | null;
}

export function useLoadAccess({
  platform,
  endpoint,
  reference,
  guarded,
  signedIn,
  hostTokens,
  customHostRules,
}: {
  platform: string;
  endpoint: string;
  /** The repo field's text. */
  reference: string;
  /** An untrusted host is in force, so credentials are withheld from it. */
  guarded: boolean;
  signedIn: boolean;
  hostTokens: readonly HostTokenField[];
  customHostRules: CustomHostRules;
}): LoadAccess {
  const [edit, setEdit] = useState<HostEdit | null>(null);
  // Kept with its host: a token typed for one server must not follow the
  // reference to another.
  const [draft, setDraft] = useState({ host: "", token: "" });

  const resolve = (ref: string) => resolveLoadHost(ref, { platform, endpoint }, edit);
  const target = resolve(reference);
  const draftFor = (host: LoadHost) => (draft.host === host.host ? draft.token : "");

  const platformToken = (host: LoadHost): string =>
    hostTokens.find(({ id }) => id === host.platform)?.value ?? "";
  const isInForce = (host: LoadHost): boolean =>
    !guarded && host.platform === platform && host.endpoint === endpoint;

  function hasCredential(host: LoadHost): boolean {
    if (host.platform === null) {
      return false;
    }
    if (hasTokenRule(customHostRules.rules, host.platform, host.endpoint)) {
      return true;
    }
    return (
      (usesPlatformToken(host.platform, host.endpoint) || isInForce(host)) &&
      (platformToken(host) !== "" || (host.platform === "github" && signedIn))
    );
  }

  function confirmedEndpoint(host: LoadHost): string | null {
    if (host.platform === null) {
      return null;
    }
    const confirmed =
      host.origin === "known" ||
      isInForce(host) ||
      (host.origin === "custom" &&
        (draftFor(host).trim() !== "" ||
          hasTokenRule(customHostRules.rules, host.platform, host.endpoint)));
    return confirmed ? host.endpoint : null;
  }

  function commitToken(host: LoadHost): string | null {
    const token = draftFor(host).trim();
    if (token === "" || host.platform === null) {
      return null;
    }
    if (!isValidToken(token)) {
      return "This token contains characters that can't be sent in a request header, or is too long.";
    }
    const isDefault = usesPlatformToken(host.platform, host.endpoint);
    // The GitHub sign-in wins over the platform's row, but not over a rule.
    const signInWins = host.platform === "github" && signedIn;
    if (isDefault && !signInWins) {
      hostTokens.find(({ id }) => id === host.platform)?.onChange(token);
    } else {
      const ruleHost = endpointHost(
        isDefault ? (defaultEndpointFor(host.platform) ?? "") : host.endpoint,
      );
      if (!isValidHost(ruleHost)) {
        return `A token can't be stored for ${host.endpoint}.`;
      }
      customHostRules.addRule(ruleHost, host.platform, token);
    }
    setDraft({ host: "", token: "" });
    return null;
  }

  return {
    view: {
      // While a link's host is in force, its banner is where tokens are allowed.
      // No host means the endpoint field is not a URL, which stops the load.
      target: target?.origin === "context" && (guarded || target.host === "") ? null : target,
      hasCredential: target !== null && hasCredential(target),
      token: target === null ? "" : draftFor(target),
      onTokenChange: (token) => setDraft({ host: target?.host ?? "", token }),
      onPlatformChange: (next) => {
        if (target !== null) {
          // The suggested address follows the platform.
          setEdit({ host: target.host, platform: next });
        }
      },
      onEndpointChange: (next) => {
        if (target !== null) {
          setEdit({
            host: target.host,
            endpoint: next,
            ...(target.platform === null ? {} : { platform: target.platform }),
          });
        }
      },
    },
    resolve,
    confirmedEndpoint,
    commitToken,
  };
}
