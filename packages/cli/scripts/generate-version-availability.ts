#!/usr/bin/env node
/**
 * Writes `packages/engine/src/data/version-availability.generated.json`: the options, allowed values, presets,
 * managers, datasources and versionings that a Renovate release since {@link FIRST_VERSION}
 * added or removed, each with the versions that have it.
 *
 * Every release tag is compared with the one before it, so only the files `renovate-names.ts`
 * reads are downloaded. An existing file is continued: a Renovate bump reads just the new tags.
 * `--all` starts over, `--check` only verifies, offline, that the file is for the pinned version.
 */
import { execFile, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { compareVersions } from "../src/version-range.ts";
import { type AvailabilityRanges, KINDS, recordVersion } from "./availability-ranges.ts";
import { currentBuild } from "./compat-table.ts";
import { type Names, readNames, SOURCE_PATHS } from "./renovate-names.ts";

const FIRST_VERSION = "43.0.0";
const REPOSITORY = "https://github.com/renovatebot/renovate";
const CONCURRENCY = 8;

interface AvailabilityFile extends AvailabilityRanges {
  /** The last version that was compared. */
  renovateVersion: string;
  firstVersion: string;
}

const outPath = fileURLToPath(
  new URL("../../engine/src/data/version-availability.generated.json", import.meta.url),
);
const pinned = currentBuild().compat["renovate"] ?? "";

function readFile(): AvailabilityFile | undefined {
  return existsSync(outPath)
    ? (JSON.parse(readFileSync(outPath, "utf8")) as AvailabilityFile)
    : undefined;
}

const run = promisify(execFile);

class TagReader {
  readonly #git: string;
  readonly #texts = new Map<string, string>();

  constructor(directory: string) {
    this.#git = directory;
  }

  async #run(...args: string[]): Promise<string> {
    const { stdout } = await run("git", ["-C", this.#git, ...args], {
      maxBuffer: 64 * 1024 * 1024,
      // A file missed by `#fetch` must fail, not be downloaded one by one.
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
    });
    return stdout;
  }

  /** `git fetch` of tags (`--depth=1`) or of blobs by id, all in one request. */
  async #fetch(refs: string[], ...options: string[]): Promise<void> {
    const args = ["-c", "fetch.negotiationAlgorithm=noop", "fetch", "--quiet", "--no-tags"];
    args.push("--no-write-fetch-head", "--filter=blob:none", ...options, "--stdin", "origin");
    const child = spawn("git", ["-C", this.#git, ...args], {
      stdio: ["pipe", "inherit", "inherit"],
    });
    child.stdin.end(refs.join("\n"));
    const code = await new Promise((resolve, reject) => {
      child.on("error", reject).on("close", resolve);
    });
    if (code !== 0) {
      throw new Error(`git fetch from ${REPOSITORY} failed (exit code ${String(code)})`);
    }
  }

  /** The release tags after `since`, or from it with `inclusive`, up to the pinned version. */
  async versions(since: string): Promise<string[]> {
    await this.#run("init", "--quiet", "--bare");
    await this.#run("remote", "add", "origin", REPOSITORY);
    await this.#run("config", "remote.origin.promisor", "true");
    await this.#run("config", "remote.origin.partialclonefilter", "blob:none");
    const listing = await this.#run("ls-remote", "--tags", "--refs", "origin");
    return listing
      .split("\n")
      .flatMap((line) => /\trefs\/tags\/(\d+\.\d+\.\d+)$/.exec(line)?.[1] ?? [])
      .filter((v) => compareVersions(v, since) >= 0 && compareVersions(v, pinned) <= 0)
      .toSorted(compareVersions);
  }

  /** Per version: the object id of every source file. Downloads the files too. */
  async load(versions: string[]): Promise<Map<string, string>[]> {
    await this.#fetch(
      versions.map((v) => `+refs/tags/${v}:refs/tags/${v}`),
      "--depth=1",
    );
    const trees: Map<string, string>[] = [];
    for (let start = 0; start < versions.length; start += CONCURRENCY) {
      const batch = versions.slice(start, start + CONCURRENCY);
      trees.push(...(await Promise.all(batch.map((version) => this.#tree(version)))));
    }
    const ids = new Set(trees.flatMap((tree) => [...tree.values()]));
    await this.#fetch([...ids]);
    for (const id of ids) {
      this.#texts.set(id, await this.#run("cat-file", "blob", id));
    }
    return trees;
  }

  async #tree(version: string): Promise<Map<string, string>> {
    const listing = await this.#run("ls-tree", "-r", version, "--", ...SOURCE_PATHS);
    return new Map(
      listing
        .split("\n")
        .map((line) => /^\d+ blob (\w+)\t(.+)$/.exec(line))
        .flatMap((match) =>
          match?.[1] && match[2] && !/\.spec\.ts$|__snapshots__/.test(match[2])
            ? [[match[2], match[1]] as const]
            : [],
        ),
    );
  }

  names(version: string, tree: Map<string, string>): Names {
    try {
      return readNames((path) => {
        const text = this.#texts.get(tree.get(path) ?? "");
        if (text === undefined) {
          throw new Error(`${path} does not exist`);
        }
        return text;
      });
    } catch (err) {
      throw new Error(
        `cannot read the names of Renovate ${version}; its sources changed shape, so ` +
          "scripts/renovate-names.ts needs an update",
        { cause: err },
      );
    }
  }
}

/** The same names from the installed package, whose modules hold the final lists. */
async function installedNames(): Promise<Omit<Names, "values">> {
  const { resolve } = createRequire(new URL("../../engine/package.json", import.meta.url));
  const load = async (path: string): Promise<unknown> =>
    import(pathToFileURL(resolve(`renovate/dist/${path}`)).href);
  const keys = async (kind: string): Promise<Set<string>> => {
    const api = (await load(`modules/${kind}/api.js`)) as { default: Map<string, unknown> };
    return new Set(api.default.keys());
  };
  const options = (await load("config/options/index.js")) as { getOptions(): { name: string }[] };
  const presets = (await load("config/presets/internal/index.js")) as {
    internalPresetNames: Set<string>;
  };
  return {
    options: new Set(options.getOptions().map(({ name }) => name)),
    presets: new Set([...presets.internalPresetNames].filter((n) => !n.startsWith("default:"))),
    managers: await keys("manager"),
    datasources: await keys("datasource"),
    versionings: await keys("versioning"),
  };
}

/** The sources are only read, never run, so a name they compute in a new way could be missed. */
async function verify(names: Names): Promise<void> {
  const installed = await installedNames();
  // Renovate adds one option per manager at runtime; those are in `managers`.
  const managerBlocks = [...installed.managers, "regex", "jsonata"];
  installed.options = installed.options.difference(new Set(managerBlocks));
  for (const kind of ["options", "presets", "managers", "datasources", "versionings"] as const) {
    const wrong = [...names[kind].symmetricDifference(installed[kind])];
    if (wrong.length > 0) {
      throw new Error(
        `scripts/renovate-names.ts disagrees with the installed Renovate ${pinned} about these ` +
          `${kind}: ${wrong.join(", ")}`,
      );
    }
  }
}

function newFile(): AvailabilityFile {
  return {
    renovateVersion: FIRST_VERSION,
    firstVersion: FIRST_VERSION,
    options: {},
    values: {},
    presets: {},
    managers: {},
    datasources: {},
    versionings: {},
  };
}

/** The file to continue. One written for a newer version cannot be: the pin was lowered. */
function startingPoint(): AvailabilityFile {
  const existing = process.argv.includes("--all") ? undefined : readFile();
  return existing && compareVersions(existing.renovateVersion, pinned) <= 0 ? existing : newFile();
}

async function generate(): Promise<void> {
  const file = startingPoint();
  const directory = mkdtempSync(join(tmpdir(), "renovate-tags-"));
  try {
    const reader = new TagReader(directory);
    const versions = await reader.versions(file.renovateVersion);
    if (versions[0] !== file.renovateVersion || versions.at(-1) !== pinned) {
      throw new Error(`no git tag for Renovate ${file.renovateVersion} or ${pinned}`);
    }
    const trees = await reader.load(versions);
    let before: Names | undefined;
    let content = "";
    for (const [index, version] of versions.entries()) {
      const tree = trees[index] ?? new Map<string, string>();
      const id = JSON.stringify([...tree]);
      if (id !== content) {
        const after = reader.names(version, tree);
        recordVersion(file, before ?? after, after, version);
        before = after;
        content = id;
      }
    }
    if (before) {
      await verify(before);
    }
    for (const kind of KINDS) {
      file[kind] = Object.fromEntries(
        Object.entries(file[kind]).toSorted(([a], [b]) => (a < b ? -1 : 1)),
      );
    }
    file.renovateVersion = pinned;
    writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`);
    process.stdout.write(`Compared ${versions.length} Renovate versions, wrote ${outPath}\n`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function check(): void {
  const found = readFile()?.renovateVersion ?? "no file";
  if (found !== pinned) {
    throw new Error(
      `packages/engine/src/data/version-availability.generated.json is not for Renovate ${pinned} (found: ${found}).\n` +
        "Run `pnpm --filter @renovate-config-debugger/cli generate:version-availability`.",
    );
  }
}

if (process.argv.includes("--check")) {
  check();
} else {
  await generate();
}
