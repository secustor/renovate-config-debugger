/**
 * Roadmap 007 — "Load from repo". Probes a repository's documented Renovate
 * config-file locations (in Renovate's own order) using the same browser
 * fetch() transports as the preset fetchers, and returns the first file that
 * exists as raw text. Kept free of any app concerns: it only knows platforms,
 * repos, endpoints and refs.
 *
 * Host-specific access lives in one module per platform under ./repo-platform,
 * behind one registry; this file only dispatches. The TRANSPORT is shared with
 * the preset fetchers (./presets/host-transport): auth headers and the two ExternalHostError shapes are the same,
 * and the URL builders live in each platform module, which the fetchers import. What is deliberately NOT shared is what
 * happens past the response: the preset fetchers wrap Renovate's
 * fetchPreset/parsePreset (file-candidate recursion, JSON parsing, sub-preset
 * lookup), semantics we do NOT want here. We want the file's exact text, one
 * probe per candidate — hence a 404 reads as null rather than
 * `PRESET_DEP_NOT_FOUND`.
 */
import { isString } from "../is";
import { jsonDocument } from "../json";
import type { HostPlatform } from "./presets/host-transport";
import { getRepoPlatform } from "./repo-platform";
import type { RepoLocation, RepoPlatformModule } from "./repo-platform/types";

/** The exported name for {@link HostPlatform} — what the barrel and the app
 *  have always called it. */
export type RepoPlatform = HostPlatform;

export interface RepoConfigRequest {
  platform: RepoPlatform;
  repo: string;
  endpoint?: string;
  ref?: string;
}

/** Roadmap 045 — ONE exact file in a repository, no candidate chain. */
export interface RepoFileRequest {
  platform: RepoPlatform;
  repo: string;
  /** Exact path inside `repo` (e.g. `org-inherited-config.json`). */
  path: string;
  endpoint?: string;
  ref?: string;
  signal?: AbortSignal;
}

export interface RepoConfigResult {
  /** The winning file's name (e.g. `renovate.json5`, `.github/renovate.json`). */
  fileName: string;
  /** Raw file text; for package.json, the JSON.stringify'd `renovate` value. */
  content: string;
  /** Every candidate probed, in order, up to and including the winner. */
  probed: string[];
}

/** Thrown when every documented location was probed and none held a config. */
export class RepoConfigNotFoundError extends Error {
  readonly probed: string[];
  /** The repository itself was readable, so it really has no config; false when
   *  it (or the ref) is missing or private, which a host does not tell apart. */
  readonly repoReadable: boolean;
  constructor(repo: string, probed: string[], repoReadable: boolean) {
    super(`No Renovate config found in ${repo} (tried ${probed.length} locations)`);
    this.name = "RepoConfigNotFoundError";
    this.probed = probed;
    this.repoReadable = repoReadable;
  }
}

/**
 * Mirrors `configFileNames` in renovate/dist/config/app-strings.js after
 * brace-expansion (`renovate.json{,c,5}` → .json/.jsonc/.json5), in order.
 * detectConfigFile walks this list and the first existing file wins. Hardcoded
 * because upstream exports `getConfigFileNames()`, not the raw `configFileNames`
 * array; `test/repo-config-drift.node.test.ts` fails when the two diverge.
 */
export const CONFIG_FILE_NAMES = [
  "renovate.json",
  "renovate.jsonc",
  "renovate.json5",
  ".github/renovate.json",
  ".github/renovate.jsonc",
  ".github/renovate.json5",
  ".gitlab/renovate.json",
  ".gitlab/renovate.jsonc",
  ".gitlab/renovate.json5",
  ".renovaterc",
  ".renovaterc.json",
  ".renovaterc.jsonc",
  ".renovaterc.json5",
  "package.json",
];

function locate(req: { platform: string; repo: string; endpoint?: string }): {
  module: RepoPlatformModule;
  location: RepoLocation;
} {
  const module = getRepoPlatform(req.platform);
  const endpoint = req.endpoint || module.defaultEndpoint;
  return {
    module,
    location: { repo: req.repo, endpoint: endpoint.endsWith("/") ? endpoint : `${endpoint}/` },
  };
}

/**
 * Probes the documented config-file locations in order and returns the first
 * that exists as raw text. A 404-equivalent moves to the next candidate; any
 * ExternalHostError (CORS / auth / rate limit) aborts immediately — probing 14
 * files against a blocked host is pointless. Throws RepoConfigNotFoundError
 * once every candidate has been exhausted.
 */
export async function fetchRepoConfig(req: RepoConfigRequest): Promise<RepoConfigResult> {
  const { module, location } = locate(req);
  // Resolved once up front where the host needs an explicit ref, not per probe.
  const ref = req.ref ?? (await module.getDefaultBranch?.(location));

  const probed: string[] = [];
  for (const fileName of CONFIG_FILE_NAMES) {
    probed.push(fileName);
    const raw = await module.getRawFile(location, fileName, ref);
    if (raw === null) {
      continue;
    }
    if (fileName === "package.json") {
      const extracted = extractPackageJsonConfig(raw);
      if (extracted === null) {
        continue; // no `renovate` key or unparseable — treat as exhausted
      }
      return { fileName, content: extracted, probed };
    }
    // Empty config file is `{}` upstream.
    return { fileName, content: raw.trim() === "" ? "{}" : raw, probed };
  }

  throw new RepoConfigNotFoundError(req.repo, probed, await module.canRead(location, ref));
}

/**
 * Roadmap 045 — fetches ONE named file from a repository as raw text, or null
 * when it is absent (a 404-equivalent). No candidate chain and no parsing: the
 * inherited-config probe knows exactly which file a real run would read
 * (`inheritConfigFileName` in `inheritConfigRepoName`), so anything else would
 * be inventing behavior Renovate does not have. Transport-level failures (CORS,
 * auth, rate limit) still throw ExternalHostError, exactly as the config probe
 * does — "the host refused us" is not "the file does not exist".
 */
export async function fetchRepoFile(req: RepoFileRequest): Promise<string | null> {
  const { module, location } = locate(req);
  return module.getRawFile(location, req.path, req.ref, req.signal);
}

/** Roadmap 078 — one recursive tree listing, for the From-repository
 *  dependency picker. Implemented by the platforms in the engine's
 *  `TREE_LISTING_PLATFORMS` contract; other platforms keep the paste-a-reference path. */
export interface RepoTreeRequest {
  platform: RepoPlatform;
  repo: string;
  endpoint?: string;
  ref?: string;
  /** Stops a superseded walk between pages. */
  signal?: AbortSignal;
}

export interface RepoTreeResult {
  /** Every blob path in the tree, in API order, each once. */
  paths: string[];
  /** The listing stopped short of the whole tree (a host or page cap). */
  truncated: boolean;
  /** The ref the listing read: pass it to {@link fetchRepoFile} so each file
   *  read skips the default-branch lookup. */
  ref?: string;
}

export async function fetchRepoTree(req: RepoTreeRequest): Promise<RepoTreeResult> {
  const { module, location } = locate(req);
  if (module.listFiles === undefined) {
    throw new Error(`repository file listing is not implemented for ${req.platform}`);
  }
  return module.listFiles(location, req.ref, req.signal);
}

/**
 * Extracts the `renovate` key from a package.json body. An object value is
 * returned pretty-printed; a string value becomes `{ "extends": [value] }`
 * (Renovate's shorthand). Returns null on parse error or a missing key so the
 * probe loop continues.
 *
 * Exported (roadmap 085 follow-up) for the same reason `CONFIG_FILE_NAMES` is:
 * the app has two surfaces that decide "does this package.json carry a config"
 * — the repo picker's badge and a pasted `…/blob/main/package.json` reference —
 * and both have to answer it the way the DISCOVERY probe here answers it. The
 * app used to keep a copy; this is the one the pinned-Renovate CI covers.
 */
export function extractPackageJsonConfig(raw: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const value = (parsed as Record<string, unknown>).renovate;
  if (value === undefined) {
    return null;
  }
  if (isString(value)) {
    return jsonDocument({ extends: [value] });
  }
  // Two-clause deliberately: an ARRAY `renovate` key is invalid config, but
  // re-serializing it is how the caller's own validator gets to say so.
  if (typeof value === "object" && value !== null) {
    return jsonDocument(value);
  }
  return null;
}
