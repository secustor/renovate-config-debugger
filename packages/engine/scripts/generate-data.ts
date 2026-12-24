#!/usr/bin/env node
/**
 * Writes the files under `src/data/` that the installed Renovate alone decides. With `--check` it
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

type ManagerFunction = "updateDependency" | "bumpPackageVersion" | "updateLockedDependency";

function managerFile() {
  const names = [...managers.keys()].toSorted();
  const having = (name: ManagerFunction) => {
    const found = names.filter((manager) => managers.get(manager)?.[name]);
    return found.length > 0 ? found : fail(`no manager has \`${name}\``);
  };
  const aliasManagers = strings(
    "the supportedManagers of registryAliases",
    optionNamed("registryAliases").supportedManagers,
  );
  const supersedes = names.flatMap((name) => {
    const superseded = managers.get(name)?.supersedesManagers ?? [];
    return superseded.length > 0 ? [[name, superseded] as const] : [];
  });
  return {
    names,
    custom: [...customManagerList],
    updateDependency: having("updateDependency"),
    bumpPackageVersion: having("bumpPackageVersion"),
    updateLockedDependency: having("updateLockedDependency"),
    // `custom` holds the managers in the list above, which the option names itself.
    unlistedRegistryAliases: modulesUsing("manager", "registryAliases").filter(
      (name) => name !== "custom" && !aliasManagers.includes(name),
    ),
    supersedes: supersedes.length > 0 ? Object.fromEntries(supersedes) : fail("none supersedes"),
  };
}

function datasourceFile() {
  const names = [...datasources.keys()].toSorted();
  return {
    names,
    defaultVersionings: Object.fromEntries(names.map((name) => [name, getDefaultVersioning(name)])),
    fallbackVersioning: getDefaultVersioning(undefined),
    releaseConstraints: modulesUsing("datasource", "constraints"),
    osvEcosystems: datasourceToOsvEcosystem,
    githubAlertDatasources: Object.values(githubEcosystemToDatasource),
    mavenCentral: MAVEN_REPO,
    ecrHostPattern: ecrRegex.source,
    ecrPublicHostPattern: ecrPublicRegex.source,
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

/** File name under `src/data/` to its content. */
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
  return fileURLToPath(new URL(`../src/data/${file}`, import.meta.url));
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
