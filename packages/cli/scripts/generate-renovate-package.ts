#!/usr/bin/env node
/**
 * Writes `packages/engine/src/data/renovate-package.generated.json`: the integrity hash of the pinned Renovate,
 * copied from this repository's lock file, which `search_renovate_source` checks its download
 * against. With `--check` it only compares; the build runs that.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { currentBuild } from "./compat-table.ts";

const outPath = fileURLToPath(
  new URL("../../engine/src/data/renovate-package.generated.json", import.meta.url),
);
const lockPath = fileURLToPath(new URL("../../../pnpm-lock.yaml", import.meta.url));
const version = currentBuild().compat["renovate"] ?? "";

const integrity = new RegExp(
  `^  renovate@${version.replaceAll(".", "\\.")}:\\n    resolution: \\{integrity: (sha512-[\\w+/=]+)`,
  "m",
).exec(readFileSync(lockPath, "utf8"))?.[1];
if (!integrity) {
  throw new Error(`pnpm-lock.yaml has no sha512 integrity for renovate@${version}`);
}
const contents = `${JSON.stringify({ renovateVersion: version, integrity }, null, 2)}\n`;

if (!process.argv.includes("--check")) {
  writeFileSync(outPath, contents);
  process.stdout.write(`Wrote the integrity of Renovate ${version} to ${outPath}\n`);
} else if (!existsSync(outPath) || readFileSync(outPath, "utf8") !== contents) {
  throw new Error(
    `packages/engine/src/data/renovate-package.generated.json is not for Renovate ${version}.\n` +
      "Run `pnpm --filter @renovate-config-debugger/cli generate:renovate-package`.",
  );
}
