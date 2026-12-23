/**
 * Browser shim for renovate/dist/util/fs/index.js — the single fs choke point
 * every manager's extract path reads through (roadmap 078). Backing it with an
 * in-memory `{ path → content }` store severs fs-extra/find-up/node:stream
 * from the bundle AND sidesteps `ensureLocalPath`'s throw when
 * `GlobalConfig.localDir` is unset (plus its `../` escape guard, replicated
 * here as a plain prefix check).
 *
 * extract.ts seeds the store through upstream's own `writeLocalFile` import,
 * so the golden project (real fs, `localDir` pointing at a temp dir) and the
 * shimmed project (this map) run the same engine code — the byte-identity
 * proof stays honest.
 *
 * Contents are stored and returned as strings: the extract callers all pass
 * an encoding, and the browser has no Buffer to hand back for the ones that
 * do not.
 */
import { join, normalize, parse } from "pathe";

const files = new Map<string, string>();
/** Which of `files` a manager looked up, so a support file nobody asked for can be named. */
const lookedUp = new Set<string>();

function keyOf(fileName: string): string {
  return normalize(fileName).replace(/^\.\//, "");
}

/** Replicates upstream `isValidPath`: relative, no null bytes, no escape.
 *  The escape test must match whole segments — upstream resolves against
 *  `localDir` and checks containment, so a name that merely BEGINS with two
 *  dots (`..build/x`) is valid there, and only a real `..` segment escapes. */
export function isValidLocalPath(path: string): boolean {
  const normalized = normalize(path);
  return (
    !path.startsWith("/") &&
    !path.includes("\0") &&
    normalized !== ".." &&
    !normalized.startsWith("../")
  );
}

export function resetLocalFiles(): void {
  files.clear();
  lookedUp.clear();
}

export function wasLookedUp(fileName: string): boolean {
  return lookedUp.has(keyOf(fileName));
}

function lookUp(key: string): boolean {
  const found = files.has(key);
  if (found) {
    lookedUp.add(key);
  }
  return found;
}

/**
 * Upstream is `upath.parse(fileName).dir`, i.e. node's `path.posix.parse`,
 * which reports `""` for a path with no directory component ("package.json",
 * ".") — and upstream's walk-up loops until it sees exactly that. pathe
 * deviates and reports `"."` there, so returning it verbatim makes
 * `findLocalSiblingOrParent("package.json", ".npmrc")` spin forever (a busy
 * loop, not a stall — nothing yields, so no test timeout can interrupt it).
 * Mapping pathe's `"."` back to `""` restores node's contract for every caller.
 */
export function getParentDir(fileName: string): string {
  const dir = parse(fileName).dir;
  return dir === "." ? "" : dir;
}

export function getSiblingFileName(fileName: string, siblingName: string): string {
  return join(getParentDir(fileName), siblingName);
}

export function readLocalFile(fileName: string, _encoding?: string): Promise<string | null> {
  if (!isValidLocalPath(fileName)) {
    return Promise.resolve(null);
  }
  const key = keyOf(fileName);
  return Promise.resolve(lookUp(key) ? (files.get(key) ?? null) : null);
}

export function writeLocalFile(fileName: string, fileContent: string): Promise<void> {
  files.set(keyOf(fileName), fileContent);
  return Promise.resolve();
}

export function deleteLocalFile(fileName: string): Promise<void> {
  files.delete(keyOf(fileName));
  return Promise.resolve();
}

export function localPathExists(pathName: string): Promise<boolean> {
  const key = keyOf(pathName);
  const asDir = `${key}/`;
  const exists = lookUp(key) || [...files.keys()].some((k) => k.startsWith(asDir));
  return Promise.resolve(exists);
}

export function localPathIsFile(pathName: string): Promise<boolean> {
  return Promise.resolve(lookUp(keyOf(pathName)));
}

export function localPathIsSymbolicLink(_pathName: string): Promise<boolean> {
  return Promise.resolve(false);
}

export function readLocalSymlink(_fileName: string): Promise<string | null> {
  return Promise.resolve(null);
}

/** Upstream semantics: walk from the file's own directory up to the root. */
export async function findLocalSiblingOrParent(
  existingFileNameWithPath: string,
  otherFileName: string,
): Promise<string | null> {
  if (existingFileNameWithPath.startsWith("/") || otherFileName.startsWith("/")) {
    return null;
  }
  let current = existingFileNameWithPath;
  while (current !== "") {
    current = getParentDir(current);
    const candidate = join(current, otherFileName);
    if (await localPathExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function findUpLocal(
  fileName: string | string[],
  cwd: string,
): Promise<string | null> {
  const names = Array.isArray(fileName) ? fileName : [fileName];
  let current = normalize(cwd);
  for (;;) {
    for (const name of names) {
      const candidate = current === "." || current === "" ? name : join(current, name);
      if (lookUp(keyOf(candidate))) {
        return keyOf(candidate);
      }
    }
    if (current === "." || current === "") {
      return null;
    }
    current = getParentDir(current) || ".";
  }
}

export async function getLocalFiles(fileNames: string[]): Promise<Record<string, string | null>> {
  const fileContentMap: Record<string, string | null> = {};
  for (const fileName of fileNames) {
    fileContentMap[fileName] = await readLocalFile(fileName, "utf8");
  }
  return fileContentMap;
}

export function readLocalDirectory(path: string): Promise<string[]> {
  // Root spellings ("", ".", "./") all normalize to keys that are never a
  // prefix of the bare keys the store uses for top-level files — the root
  // listing is the zero-length prefix instead.
  const key = keyOf(path);
  const prefix = key === "." || key === "" ? "" : `${key}/`;
  const names = new Set<string>();
  for (const storedKey of files.keys()) {
    if (storedKey.startsWith(prefix)) {
      const name = storedKey.slice(prefix.length).split("/")[0];
      if (name !== undefined && name !== "") {
        names.add(name);
      }
    }
  }
  return Promise.resolve([...names]);
}

export function statLocalFile(_fileName: string): Promise<null> {
  return Promise.resolve(null);
}

export function renameLocalFile(_fromFile: string, _toFile: string): Promise<void> {
  return Promise.resolve();
}

export function chmodLocalFile(_fileName: string, _mode: number): Promise<void> {
  return Promise.resolve();
}

export function ensureDir(_dirName: string): Promise<void> {
  return Promise.resolve();
}

export function ensureLocalDir(dirName: string): Promise<string> {
  return Promise.resolve(keyOf(dirName));
}

// ---- cache-path surface: never exercised on the single-file extract path ---

export function privateCacheDir(): string {
  return "/__renovate-private-cache";
}

export function ensureCacheDir(name: string): Promise<string> {
  return Promise.resolve(`/__renovate-cache/others/${name}`);
}

export function readCacheFile(_fileName: string, _encoding?: string): Promise<null> {
  return Promise.resolve(null);
}

export function outputCacheFile(_file: string, _data: unknown): Promise<void> {
  return Promise.resolve();
}

export function cachePathExists(_pathName: string): Promise<boolean> {
  return Promise.resolve(false);
}

export function statCacheFile(_pathName: string): Promise<null> {
  return Promise.resolve(null);
}

export function rmCache(_path: string): Promise<void> {
  return Promise.resolve();
}

export function renameCacheFile(_fromFile: string, _toFile: string): Promise<void> {
  return Promise.resolve();
}

export function createCacheWriteStream(_path: string): never {
  throw new Error("cache streams are not available in the browser");
}

export function createCacheReadStream(_path: string): never {
  throw new Error("cache streams are not available in the browser");
}

export function pipeline(..._streams: unknown[]): Promise<void> {
  return Promise.reject(new Error("stream pipelines are not available in the browser"));
}

export function readSystemFile(_fileName: string, _encoding?: string): Promise<null> {
  return Promise.resolve(null);
}

export function writeSystemFile(_fileName: string, _data: unknown): Promise<void> {
  return Promise.resolve();
}
