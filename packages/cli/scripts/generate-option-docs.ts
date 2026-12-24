#!/usr/bin/env node
/**
 * Writes `packages/engine/src/data/option-docs.generated.json`: the option documentation from the renovate git
 * tag that equals the pinned version (the published package ships no docs). With `--check` it
 * only verifies, offline, that the committed file is for that version; the build runs that.
 *
 * The engine's `generate:registries` runs this too, so a Renovate bump PR regenerates it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { currentBuild } from "./compat-table.ts";
import { splitOptionDocs } from "./option-doc-sections.ts";

const PAGES = ["configuration-options", "self-hosted-configuration"];
const ATTEMPTS = 4;
/** Far below the real count (about 385): it only catches a page whose layout changed. */
const MIN_SECTIONS = 300;

const outPath = fileURLToPath(
  new URL("../../engine/src/data/option-docs.generated.json", import.meta.url),
);
const version = currentBuild().compat["renovate"];

async function fetchPage(page: string): Promise<string> {
  const url = `https://raw.githubusercontent.com/renovatebot/renovate/${version}/docs/usage/${page}.md`;
  let failure: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (response.ok) {
        return await response.text();
      }
      failure = `HTTP ${response.status}`;
    } catch (err) {
      failure = err;
    }
    if (attempt < ATTEMPTS) {
      await sleep(attempt * 2_000);
    }
  }
  throw new Error(`could not fetch ${url}: ${String(failure)}`);
}

async function generate(): Promise<void> {
  const sections: Record<string, string> = {};
  for (const markdown of await Promise.all(PAGES.map(fetchPage))) {
    for (const [name, text] of splitOptionDocs(markdown)) {
      // `hostRules` is on both pages.
      sections[name] = [sections[name], text].filter(Boolean).join("\n\n");
    }
  }
  const count = Object.keys(sections).length;
  if (count < MIN_SECTIONS) {
    throw new Error(`only ${count} option sections found in Renovate ${version}'s docs`);
  }
  mkdirSync(new URL("../../engine/src/data/", import.meta.url), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify({ renovateVersion: version, sections }, null, 2)}\n`);
  process.stdout.write(`Wrote ${count} option sections from Renovate ${version} to ${outPath}\n`);
}

function check(): void {
  const found = existsSync(outPath)
    ? (JSON.parse(readFileSync(outPath, "utf8")) as { renovateVersion: string }).renovateVersion
    : "no file";
  if (found !== version) {
    throw new Error(
      `packages/engine/src/data/option-docs.generated.json is not for Renovate ${version} (found: ${found}).\n` +
        "Run `pnpm --filter @renovate-config-debugger/cli generate:option-docs`.",
    );
  }
}

if (process.argv.includes("--check")) {
  check();
} else {
  await generate();
}
