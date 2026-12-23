import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const PACKAGES = join(import.meta.dirname, "..", "..");

/** The sources of a package's `src/` that name `node-managers` in an import. */
function importers(pkg: string): string[] {
  const src = join(PACKAGES, pkg, "src");
  return readdirSync(src, { encoding: "utf8", recursive: true })
    .filter((name) => /\.tsx?$/.test(name))
    .filter((name) =>
      /(?:from|import)\s*\(?\s*"[^"]*\/node-managers"/.test(readFileSync(join(src, name), "utf8")),
    );
}

describe("the managers only the CLI runs", () => {
  it("are imported by the CLI and by nothing the browser loads", () => {
    expect(importers("cli")).toContain("questions/extract.ts");
    expect(importers("engine")).toEqual([]);
    expect(importers("app")).toEqual([]);
  });
});
