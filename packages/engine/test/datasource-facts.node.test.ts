/**
 * Guards the CLI's `datasource-facts.generated.json` and the hand-written corrections in its
 * generator. Runs in Node, where the real datasource modules are safe to load.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import facts from "../../cli/src/data/datasource-facts.generated.json";

const generator = fileURLToPath(
  new URL("../scripts/generate-datasource-facts.mjs", import.meta.url),
);
const root = join(
  dirname(createRequire(import.meta.url).resolve("renovate/package.json")),
  "dist/modules/datasource",
);

/** Datasources whose own code sets `field` although the fact says they do not deliver it. */
function contradicting(saysNo: (name: string) => boolean, field: RegExp): string[] {
  return Object.keys(facts.datasources)
    .filter(saysNo)
    .filter((name) =>
      readdirSync(join(root, name), { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".js"))
        .some((file) => field.test(readFileSync(join(root, name, file), "utf8"))),
    );
}

it("describes the pinned Renovate (generated-file drift guard)", () => {
  expect(() => execFileSync(process.execPath, [generator, "--check"])).not.toThrow();
});

it("no datasource marked as lacking a fact returns it: else it needs a correction", () => {
  const datasources: Readonly<Record<string, { releaseTimestamps: string; sourceUrl: string }>> =
    facts.datasources;
  const noTimestamps = (name: string) => datasources[name]?.releaseTimestamps === "no";
  // azure-tags sets it to null.
  expect(contradicting(noTimestamps, /\breleaseTimestamp\b(?!: null)|NpmDatasource/)).toEqual([]);
  const noSourceUrl = (name: string) => datasources[name]?.sourceUrl === "none";
  expect(contradicting(noSourceUrl, /\bsourceUrl\b/)).toEqual([]);
});
