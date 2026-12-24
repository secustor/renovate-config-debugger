#!/usr/bin/env node
/**
 * Writes the files under `data/` that the installed Renovate alone decides. With `--check` it
 * only compares. `generate:registries` runs it, then the three CLI scripts that need more input.
 *
 * It runs in plain Node because the `api.js` maps import every manager and datasource, which the
 * browser bundle must not reach. `test/generated-data.node.test.ts` fails when a file is outdated.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getConfigFileNames } from "renovate/dist/config/app-strings.js";
import { getOptions } from "renovate/dist/config/options/index.js";
import { groups } from "renovate/dist/config/presets/internal/index.js";
import datasources from "renovate/dist/modules/datasource/api.js";
import { getDefaultVersioning } from "renovate/dist/modules/datasource/common.js";
import { ecrPublicRegex, ecrRegex } from "renovate/dist/modules/datasource/docker/ecr.js";
import { MAVEN_REPO } from "renovate/dist/modules/datasource/maven/common.js";
import managers from "renovate/dist/modules/manager/api.js";
import { customManagerList } from "renovate/dist/modules/manager/custom/index.js";
import {
  datasourceToOsvEcosystem,
  githubEcosystemToDatasource,
} from "renovate/dist/util/vulnerability/ecosystem.js";
import pkg from "renovate/package.json" with { type: "json" };
import { datasourceFacts } from "./datasource-facts.ts";
import {
  localPresetPlatforms,
  lookupConfigReads,
  managerScopedOptions,
  modulesUsing,
  npmLockFiles,
  pep621LockFiles,
  registryFiles,
  replacementOptions,
  updateTypeBlocks,
} from "./renovate-source.ts";

const options = new Map(getOptions().map((option) => [option.name, option]));

function fail(what: string): never {
  throw new Error(`packages/engine/scripts/generate-data.ts: ${what}`);
}

function optionNamed(name: string) {
  return options.get(name) ?? fail(`Renovate has no option \`${name}\``);
}

function known(names: readonly string[]): string[] {
  return names.map((name) => optionNamed(name).name);
}

function strings(what: string, value: unknown): string[] {
  const list: unknown[] = Array.isArray(value) ? value : [];
  const found = list.filter((item) => typeof item === "string");
  return found.length > 0 && found.length === list.length
    ? found
    : fail(`${what}: not a list of strings`);
}

function textDefault(name: string): string {
  const value: unknown = optionNamed(name).default;
  return typeof value === "string" ? value : fail(`\`${name}\` has no text as its default`);
}

/** Options the lookup reads for something else than the choice of a version. Any new option it
 *  reads counts as one that chooses a version until it is listed here. */
const OTHER_LOOKUP_OPTIONS: ReadonlySet<string> = new Set([
  // whether there is a lookup, where it looks, and what it reports
  "abandonmentThreshold",
  "packageRules",
  "registryUrls",
  "updatePinnedDependencies",
  // `check-versions.ts` names these as not modelled
  "constraints",
  "constraintsFiltering",
  "constraintsVersioning",
  "internalChecksFilter",
  "minimumReleaseAge",
  "pinDigests",
  "rollbackPrs",
  "vulnerabilityFixStrategy",
  ...replacementOptions(),
]);

function lookupOptions(): { lookup: string[]; earlyLookup: string[] } {
  const reads = lookupConfigReads();
  const outdated = [...OTHER_LOOKUP_OPTIONS].filter((name) => !reads.has(name));
  if (outdated.length > 0) {
    fail(`the lookup no longer reads ${outdated.join(", ")}: remove it from OTHER_LOOKUP_OPTIONS`);
  }
  const lookup = [...reads.keys()]
    .filter((name) => options.has(name) && !OTHER_LOOKUP_OPTIONS.has(name))
    .toSorted();
  return { lookup, earlyLookup: lookup.filter((name) => reads.get(name)?.has("early")) };
}

/** The directory names in the default `ignorePaths`, which has only `**\/name/**` globs. */
function ignoredDirectories(): string[] {
  return strings("the default ignorePaths", optionNamed("ignorePaths").default).map(
    (glob) =>
      /^\*\*\/([\w-]+)\/\*\*$/.exec(glob)?.[1] ??
      fail(`cannot read the default ignorePaths ${glob}`),
  );
}

function optionFile() {
  return {
    updateTypes: strings(
      "the allowedValues of matchUpdateTypes",
      optionNamed("matchUpdateTypes").allowedValues,
    ),
    updateTypeBlocks: known(updateTypeBlocks()),
    managerScoped: known(managerScopedOptions()),
    replacement: known(replacementOptions()),
    ...lookupOptions(),
    ignoredDirectories: ignoredDirectories(),
    inheritConfigRepoName: textDefault("inheritConfigRepoName"),
    inheritConfigFileName: textDefault("inheritConfigFileName"),
  };
}

/** Keyed by name; a fact that does not apply is left out. */
type Entry = Record<string, unknown>;

function entriesOf(what: string, names: string[], entry: (name: string) => Entry) {
  const entries = names.map((name) => {
    const facts = Object.entries(entry(name)).filter(([, value]) => value !== undefined);
    return [name, Object.fromEntries(facts) as Entry] as const;
  });
  return {
    entries: Object.fromEntries(entries),
    /** Fails when no entry has the fact: then upstream changed, not every manager. */
    require: (...wanted: string[]) => {
      const lost = wanted.filter((fact) => !entries.some(([, facts]) => fact in facts));
      return lost.length === 0 || fail(`no ${what} has \`${lost.join("`, `")}\``);
    },
  };
}

function managerFile() {
  const listed = strings(
    "the supportedManagers of registryAliases",
    optionNamed("registryAliases").supportedManagers,
  );
  const usingAliases = modulesUsing("manager", "registryAliases");
  const { entries, require } = entriesOf("manager", [...managers.keys()].toSorted(), (name) => {
    const manager = managers.get(name);
    const supersedes = manager?.supersedesManagers ?? [];
    return {
      updateDependency: manager?.updateDependency ? true : undefined,
      bumpPackageVersion: manager?.bumpPackageVersion ? true : undefined,
      updateLockedDependency: manager?.updateLockedDependency ? true : undefined,
      // Reads `registryAliases`, but the option's own metadata does not say so.
      unlistedRegistryAliases:
        usingAliases.includes(name) && !listed.includes(name) ? true : undefined,
      supersedes: supersedes.length > 0 ? supersedes : undefined,
    };
  });
  require("updateDependency", "bumpPackageVersion", "updateLockedDependency", "supersedes");
  return { custom: [...customManagerList], managers: entries };
}

/** The one GitHub alert ecosystem that maps to the datasource. */
function githubAlertEcosystem(datasource: string): string | undefined {
  const found = Object.entries(githubEcosystemToDatasource)
    .filter(([, names]) => names.some((name: string) => name === datasource))
    .map(([ecosystem]) => ecosystem);
  return found.length > 1 ? fail(`${datasource} has several GitHub ecosystems`) : found[0];
}

function datasourceFile() {
  const names = [...datasources.keys()].toSorted();
  const osv = new Map<string, string>(Object.entries(datasourceToOsvEcosystem));
  const mapped = [...osv.keys(), ...Object.values(githubEcosystemToDatasource).flat()];
  const unknown = mapped.filter((name) => !datasources.has(name));
  if (unknown.length > 0) {
    fail(`the alert ecosystems name unknown datasources: ${unknown.join(", ")}`);
  }
  const withConstraints = modulesUsing("datasource", "constraints");
  const { entries, require } = entriesOf("datasource", names, (name) => ({
    defaultVersioning: getDefaultVersioning(name),
    releaseConstraints: withConstraints.includes(name) ? true : undefined,
    osvEcosystem: osv.get(name),
    githubAlertEcosystem: githubAlertEcosystem(name),
  }));
  require("releaseConstraints", "osvEcosystem", "githubAlertEcosystem");
  return {
    fallbackVersioning: getDefaultVersioning(undefined),
    mavenCentral: MAVEN_REPO,
    ecrHostPattern: ecrRegex.source,
    ecrPublicHostPattern: ecrPublicRegex.source,
    datasources: entries,
  };
}

function lockFilesOf(manager: string): string[] {
  const files = managers.get(manager)?.lockFileMaintenanceSupport?.fileNames;
  return strings(`the lock files of ${manager}`, files).toSorted();
}

function repositoryFile() {
  return {
    config: getConfigFileNames(),
    // The lock files that decide which of two managers keeps a package file.
    lock: {
      npm: npmLockFiles(),
      bun: lockFilesOf("bun"),
      deno: lockFilesOf("deno"),
      pep621: pep621LockFiles(),
    },
    registry: registryFiles(),
  };
}

function presetFile() {
  return { groups: Object.keys(groups), localPlatforms: localPresetPlatforms() };
}

/** File name under `data/` to its content. */
export function dataFiles(): Record<string, string> {
  const files = {
    options: optionFile(),
    managers: managerFile(),
    datasources: datasourceFile(),
    "repository-files": repositoryFile(),
    presets: presetFile(),
    "datasource-facts": { datasources: datasourceFacts() },
  };
  return Object.fromEntries(
    Object.entries(files).map(([name, content]) => [
      `${name}.generated.json`,
      `${JSON.stringify({ renovateVersion: pkg.version, ...content }, null, 2)}\n`,
    ]),
  );
}

export function dataPath(file: string): string {
  return fileURLToPath(new URL(`../data/${file}`, import.meta.url));
}

if (import.meta.main) {
  const files = Object.entries(dataFiles());
  if (process.argv.includes("--check")) {
    const outdated = files
      .filter(([file, content]) => {
        const path = dataPath(file);
        return !existsSync(path) || readFileSync(path, "utf8") !== content;
      })
      .map(([file]) => file);
    if (outdated.length > 0) {
      fail(
        `${outdated.join(", ")} not up to date with Renovate ${pkg.version}. ` +
          "Run `pnpm --filter @renovate-config-debugger/engine generate:registries`.",
      );
    }
  } else {
    for (const [file, content] of files) {
      writeFileSync(dataPath(file), content);
      process.stdout.write(`Wrote ${dataPath(file)}\n`);
    }
  }
}
