import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const PACKAGES = join(import.meta.dirname, "..", "..");

/** The sources of a package's `src/` that import a file whose path ends like `module`. */
function importers(pkg: string, module: string): string[] {
  const specifier = new RegExp(`(?:from|import)\\s*\\(?\\s*"[^"]*/${module}"`);
  const src = join(PACKAGES, pkg, "src");
  return readdirSync(src, { encoding: "utf8", recursive: true })
    .filter((name) => /\.tsx?$/.test(name))
    .filter((name) => specifier.test(readFileSync(join(src, name), "utf8")));
}

describe("the managers only the CLI runs", () => {
  it("are imported by the CLI and by nothing the browser loads", () => {
    expect(importers("cli", "node-managers")).toContain("questions/extract.ts");
    expect(importers("engine", "node-managers")).toEqual([]);
    expect(importers("app", "node-managers")).toEqual([]);
  });
});

/** Together 390 kB. The CLI loads each only for a question that needs it. */
const CLI_DATA = ["datasource-facts", "option-docs", "renovate-package", "version-availability"];

describe("the data only the CLI reads", () => {
  it.each(CLI_DATA)("%s is imported by the CLI alone", (name) => {
    const file = `data/${name}(?:\\.generated\\.json)?`;
    expect(importers("cli", file)).toContain("generated-data.ts");
    expect(importers("engine", file)).toEqual([]);
    expect(importers("app", file)).toEqual([]);
  });
});
