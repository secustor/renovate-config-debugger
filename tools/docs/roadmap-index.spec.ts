import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Roadmap numbers are cited from code and docs, so each must name one doc. */
const roadmapDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "roadmap");

const numbered = readdirSync(roadmapDir).filter((f) => /^\d{3}-.*\.md$/.test(f));
const readme = readFileSync(join(roadmapDir, "README.md"), "utf8");

describe("roadmap numbering", () => {
  it("has no two docs sharing a NNN prefix", () => {
    const counts = new Map<string, number>();
    for (const f of numbered) {
      const prefix = f.slice(0, 3);
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
    expect([...counts].filter(([, n]) => n > 1).map(([p]) => p)).toEqual([]);
  });

  it("lists every numbered doc in README.md exactly once", () => {
    const rows = readme.split("\n").filter((l) => l.startsWith("| ["));
    const bad = numbered.filter(
      (f) => rows.filter((l) => l.includes(`](${f})`) && l.indexOf(`](${f})`) < 12).length !== 1,
    );
    expect(bad).toEqual([]);
  });
});
