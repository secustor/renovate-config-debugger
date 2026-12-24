/**
 * Regenerates `src/data/` in memory from the installed Renovate and compares. A failure means that
 * nobody ran the engine's `generate:registries` after a Renovate update. The option docs, the
 * version table and the package hash need more input, so the CLI checks those.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { dataFiles, dataPath } from "../scripts/generate-data";

it.each(Object.entries(dataFiles()))("%s is up to date", (file, content) => {
  expect(readFileSync(dataPath(file), "utf8")).toBe(content);
});
