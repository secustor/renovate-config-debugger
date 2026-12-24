import { isPlainObject } from "@renovate-config-debugger/engine/is";

/** Renovate's own `redactedFields` (lib/util/sanitize.ts), plus the options it
 *  does not redact by name whose values can hold a credential. */
const SECRET_KEYS: ReadonlySet<string> = new Set([
  "authorization",
  "token",
  "githubAppKey",
  "npmToken",
  "npmrc",
  "privateKey",
  "privateKeyOld",
  "gitPrivateKey",
  "forkToken",
  "password",
  "httpsCertificate",
  "httpsPrivateKey",
  "httpsCertificateAuthority",
  "secrets",
  "gitPrivateKeyPassphrase",
  "env",
  "processEnv",
  "customEnvVariables",
  "dockerCliOptions",
  "headers",
  "redisUrl",
]);

function strip(value: unknown, removed: Set<string>): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => strip(entry, removed));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SECRET_KEYS.has(key)) {
      removed.add(key);
    } else {
      out[key] = strip(entry, removed);
    }
  }
  return out;
}

/** A self-hosted layer as a share link may carry it: a bot's config is where
 *  its credentials live, and a link must never hold one. */
export function withoutSecrets(config: Record<string, unknown>): {
  config: Record<string, unknown>;
  removed: string[];
} {
  const removed = new Set<string>();
  const stripped = strip(config, removed) as Record<string, unknown>;
  return { config: stripped, removed: [...removed] };
}
