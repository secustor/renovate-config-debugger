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
import datasources from "renovate/dist/modules/datasource/api.js";
import { getDefaultVersioning } from "renovate/dist/modules/datasource/common.js";
import managers from "renovate/dist/modules/manager/api.js";
import {
  datasourceToOsvEcosystem,
  githubEcosystemToDatasource,
} from "renovate/dist/util/vulnerability/ecosystem.js";
import pkg from "renovate/package.json" with { type: "json" };
import { datasourceFacts } from "./datasource-facts.ts";
import { modulesUsing } from "./renovate-source.ts";

const options = new Map(getOptions().map((option) => [option.name, option]));

function fail(what: string): never {
  throw new Error(`packages/engine/scripts/generate-data.ts: ${what}`);
}

function optionNamed(name: string) {
  return options.get(name) ?? fail(`Renovate has no option \`${name}\``);
}

function strings(what: string, value: unknown): string[] {
  const list: unknown[] = Array.isArray(value) ? value : [];
  const found = list.filter((item) => typeof item === "string");
  return found.length > 0 && found.length === list.length
    ? found
    : fail(`${what}: not a list of strings`);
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
  return { managers: entries };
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
    datasources: entries,
  };
}

/** File name under `data/` to its content. */
export function dataFiles(): Record<string, string> {
  const files = {
    managers: managerFile(),
    datasources: datasourceFile(),
    "repository-files": { config: getConfigFileNames() },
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
