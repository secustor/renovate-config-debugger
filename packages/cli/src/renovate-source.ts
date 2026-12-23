import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { errorMessage } from "@renovate-config-debugger/engine/errors";
import { CliError } from "./io";
import { readTarball } from "./tarball";

/**
 * The published source of one Renovate version, for `search_renovate_source`. It is fetched once
 * from the package registry, must match the hash this CLI was built with, and is only ever read:
 * the tarball is cached as it is, and its files stay in memory.
 */

export interface PackageRef {
  renovateVersion: string;
  /** `sha512-<base64>`, as in the lock file. */
  integrity: string;
}

type Env = Readonly<Record<string, string | undefined>>;

const PUBLIC_REGISTRY = "https://registry.npmjs.org/";
const DOWNLOAD_TIMEOUT_MS = 60_000;
/** The tarball is about 3 MB. */
const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

// `node:path` is another package in this module graph, and `/` works on every system.
const join = (...parts: string[]): string => parts.join("/");
const isAbsolute = (path: string): boolean => /^(?:\/|\\\\|[A-Za-z]:[\\/])/.test(path);

async function readOptional(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch {
    return undefined;
  }
}

/**
 * The registry the USER configured. The working folder's `.npmrc` is not read: it belongs to the
 * repository under inspection, which must not choose where requests go.
 */
export async function userRegistry(env: Env): Promise<URL> {
  const home = env.HOME ?? env.USERPROFILE;
  const npmrc = home ? (await readOptional(join(home, ".npmrc")))?.toString("utf8") : undefined;
  const written = /^\s*registry\s*=\s*"?([^\s"]+)/m.exec(npmrc ?? "")?.[1];
  const configured =
    env.npm_config_registry ??
    env.NPM_CONFIG_REGISTRY ??
    written?.replaceAll(/\$\{(\w+)\}/g, (_match, name: string) => env[name] ?? "");
  const text = configured || PUBLIC_REGISTRY;
  const url = URL.parse(text.endsWith("/") ? text : `${text}/`);
  if (!url || !["https:", "http:"].includes(url.protocol)) {
    throw new CliError("the configured package registry is not an http(s) URL");
  }
  // Never sent and never shown.
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url;
}

function cacheFolder(env: Env): string | undefined {
  const base = [env.XDG_CACHE_HOME, env.LOCALAPPDATA].find((path) => path && isAbsolute(path));
  const home = env.HOME ?? env.USERPROFILE;
  if (base) {
    return join(base, "renovate-config-debugger");
  }
  return home && isAbsolute(home) ? join(home, ".cache", "renovate-config-debugger") : undefined;
}

function matches(tarball: Uint8Array, integrity: string): boolean {
  return `sha512-${createHash("sha512").update(tarball).digest("base64")}` === integrity;
}

async function readLimited(response: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_DOWNLOAD_BYTES) {
      throw new Error("the answer is too large");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function download(url: URL): Promise<Buffer> {
  try {
    const response = await fetch(url, {
      // A redirect would send the request to a host the user did not configure.
      redirect: "error",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await readLimited(response);
  } catch (err) {
    const cause = err instanceof Error && err.cause ? ` (${errorMessage(err.cause)})` : "";
    throw new CliError(
      `Renovate's source is not available: could not download ${url.href}: ` +
        `${errorMessage(err)}${cause}. It is needed once and then cached. Do not look for it on ` +
        "disk; mark claims about Renovate's code as unverified.",
    );
  }
}

/** Best effort: without a writable cache the next process downloads again. */
async function store(folder: string, fileName: string, tarball: Buffer): Promise<void> {
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const partial = join(folder, `${fileName}.${process.pid}.tmp`);
    await writeFile(partial, tarball, { mode: 0o600 });
    await rename(partial, join(folder, fileName));
    // One version is enough; the pin moves often.
    const old = (await readdir(folder)).filter(
      (name) => /^renovate-[\d.]+\.tgz$/.test(name) && name !== fileName,
    );
    await Promise.all(old.map((name) => rm(join(folder, name), { force: true })));
  } catch {
    // See above.
  }
}

/** The package's JavaScript files, by path below its root: `dist/config/index.js`. */
export async function loadRenovateSource(ref: PackageRef, env: Env): Promise<Map<string, string>> {
  const fileName = `renovate-${ref.renovateVersion}.tgz`;
  const folder = cacheFolder(env);
  let tarball = folder ? await readOptional(join(folder, fileName)) : undefined;
  if (!tarball || !matches(tarball, ref.integrity)) {
    const url = new URL(`renovate/-/${fileName}`, await userRegistry(env));
    tarball = await download(url);
    if (!matches(tarball, ref.integrity)) {
      throw new CliError(
        `Renovate's source is not available: ${url.href} is not the package this tool was built ` +
          "with (integrity mismatch), so it was not used.",
      );
    }
    if (folder) {
      await store(folder, fileName, tarball);
    }
  }
  return readTarball(tarball, (path) => path.startsWith("dist/") && path.endsWith(".js"));
}
