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
import datasources from "renovate/dist/modules/datasource/api.js";
import { getDefaultVersioning } from "renovate/dist/modules/datasource/common.js";
import managers from "renovate/dist/modules/manager/api.js";
import pkg from "renovate/package.json" with { type: "json" };
import { datasourceFacts } from "./datasource-facts.ts";

function fail(what: string): never {
  throw new Error(`packages/engine/scripts/generate-data.ts: ${what}`);
}

/** Both files are keyed by name, so a new manager or datasource is one new entry. */
function managerFile() {
  return {
    managers: Object.fromEntries([...managers.keys()].toSorted().map((name) => [name, {}])),
  };
}

function datasourceFile() {
  const names = [...datasources.keys()].toSorted();
  return {
    datasources: Object.fromEntries(
      names.map((name) => [name, { defaultVersioning: getDefaultVersioning(name) }]),
    ),
  };
}

/** File name under `data/` to its content. */
export function dataFiles(): Record<string, string> {
  const files = {
    managers: managerFile(),
    datasources: datasourceFile(),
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
