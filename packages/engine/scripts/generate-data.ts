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
    releaseConstraints: modulesUsing("datasource", "constraints"),
    osvEcosystems: datasourceToOsvEcosystem,
    githubAlertDatasources: Object.values(githubEcosystemToDatasource),
  };
}

/** File name under `src/data/` to its content. */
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
