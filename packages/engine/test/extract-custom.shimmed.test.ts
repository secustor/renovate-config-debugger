/**
 * Shimmed twin of extract-custom.node.test.ts: the browser module graph runs
 * the same `customManagers` blocks — the extraction path is the one the
 * feasibility spike proved needs no new shims — and must reproduce the golden
 * project's file snapshots byte-for-byte.
 */
import { describe, expect, it } from "vitest";
import { type CustomManagerInput, extractCustomDeps, matchExtractableManagers } from "../src/index";
import {
  BROKEN_REGEX_BLOCK,
  CUSTOM_EXTRACT_CASES,
  customExtractSnapshotPath,
  JSONATA_BLOCK,
  REGEX_BLOCK,
} from "./extract-custom-cases";
import { mustExtract } from "./helpers";

describe("extractCustomDeps (shimmed)", () => {
  for (const c of CUSTOM_EXTRACT_CASES) {
    it(`extracts ${c.name}, byte-identical to golden`, async () => {
      const outcome = mustExtract(
        await extractCustomDeps({ fileName: c.fileName, content: c.content, block: c.block }),
      );
      expect(
        outcome.file.deps.map((dep) => ({
          depName: dep.depName,
          currentValue: dep.currentValue,
        })),
      ).toEqual(c.expectDeps);
      await expect(JSON.stringify(outcome.file, null, 2)).toMatchFileSnapshot(
        customExtractSnapshotPath(c.name),
      );
    });
  }

  it("reports extract-error for a matchStrings pattern that will not compile", async () => {
    // The browser falls back to native RegExp (spike §3): an uncompilable
    // pattern still has to come back as an outcome, never as a throw.
    const outcome = await extractCustomDeps({
      fileName: "Dockerfile",
      content: "FROM alpine:3.20\n",
      block: BROKEN_REGEX_BLOCK,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      return;
    }
    expect(outcome.reason).toBe("extract-error");
  });

  it("reports unsupported-manager for a customType the engine cannot run", async () => {
    const outcome = await extractCustomDeps({
      fileName: "Dockerfile",
      content: "FROM alpine:3.20\n",
      block: { customType: "yamlpath", managerFilePatterns: ["**/Dockerfile"] },
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      return;
    }
    expect(outcome.reason).toBe("unsupported-manager");
  });

  it("walks custom blocks through the shimmed getMatchingFiles", () => {
    const paths = ["package.json", "build/versions.txt", "config/deps.yaml"];
    const walk = matchExtractableManagers(paths, {
      customManagers: [
        { ...REGEX_BLOCK, managerFilePatterns: ["**/versions.txt"] },
        { ...JSONATA_BLOCK, managerFilePatterns: ["**/deps.yaml"] },
        { ...REGEX_BLOCK, managerFilePatterns: ["**/versions.txt"], enabled: false },
      ],
    });
    expect(walk.customManagersConsidered).toBe(2);
    expect(walk.files.map((file) => file.path)).toEqual(paths);
    expect(walk.files[1]?.managers).toEqual(["custom.regex"]);
    expect(walk.files[1]?.customBlocks).toEqual([0]);
    expect(walk.files[2]?.managers).toEqual(["custom.jsonata"]);
    expect(walk.files[2]?.customBlocks).toEqual([1]);
  });
});

/** What the explain option adds to a run over a file with `content`. */
async function explain(block: CustomManagerInput, content: string) {
  const outcome = await extractCustomDeps({
    fileName: "versions.txt",
    content,
    block,
    explain: true,
  });
  return outcome.explanation;
}

describe("extractCustomDeps explained (shimmed only: upstream says why in its log)", () => {
  const regex = { customType: "regex", datasourceTemplate: "docker" };

  it("counts the matches of each matchString", async () => {
    const block = {
      ...regex,
      matchStrings: ["(?<depName>\\w+)=(?<currentValue>\\d+)", "absent(?<depName>x)"],
    };
    expect(await explain(block, "node=20\nredis=7\n")).toEqual({
      matchStrings: [
        { index: 0, matches: 2 },
        { index: 1, matches: 0, problem: "matches nothing in the file" },
      ],
      problems: [],
    });
  });

  it("counts a recursive pattern inside the previous one's matches", async () => {
    const block = {
      ...regex,
      matchStringsStrategy: "recursive",
      matchStrings: ["\\[.*?\\]", "(?<depName>node)=(?<currentValue>\\d+)"],
    };
    const report = await explain(block, "[a=1] node=20");
    expect(report?.matchStrings).toEqual([
      { index: 0, matches: 1 },
      { index: 1, matches: 0, problem: "matches nothing inside the matches of matchStrings[0]" },
    ]);
  });

  it("says what a discarded match lacks", async () => {
    const block = { customType: "regex", matchStrings: ["(?<depName>\\w+)=(?<currentValue>\\d+)"] };
    expect((await explain(block, "node=20"))?.problems).toEqual([
      "1 of the matches discarded, because they set no datasource",
    ]);
  });

  it("names the pattern that does not compile", async () => {
    const outcome = await extractCustomDeps({
      fileName: "versions.txt",
      content: "",
      block: { ...regex, matchStrings: ["fine", "(?<depName>[a-z"] },
      explain: true,
    });
    expect(outcome).toMatchObject({ ok: false, reason: "extract-error" });
    expect(outcome.explanation?.matchStrings[1]?.problem).toContain("Invalid regular expression");
  });

  it("explains JSONata queries and files that do not parse", async () => {
    const jsonata = { customType: "jsonata", fileFormat: "json", datasourceTemplate: "docker" };
    const block = { ...jsonata, matchStrings: ["absent", "$sum(name)", "name"] };
    expect((await explain(block, '{"name":"node"}'))?.matchStrings).toEqual([
      { index: 0, problem: "returned nothing" },
      { index: 1, problem: expect.stringMatching(/^failed: Argument 1 of function/) as string },
      {
        index: 2,
        problem: expect.stringContaining("something other than dependency objects") as string,
      },
    ]);
    expect((await explain(block, "{"))?.problems).toEqual([
      expect.stringContaining("the file cannot be parsed as json: "),
    ]);
    const broken = await extractCustomDeps({
      fileName: "a.json",
      content: "{}",
      block: { ...jsonata, matchStrings: ["a.{"] },
    });
    expect(broken).toMatchObject({ message: 'Expected ":" before end of expression' });
  });

  it("takes the credentials out of registry URLs", async () => {
    const outcome = await extractCustomDeps({
      fileName: "versions.txt",
      content: "https://user:s3cret@r.example.com node=20",
      block: {
        ...regex,
        matchStrings: ["(?<registryUrl>\\S+) (?<depName>\\w+)=(?<currentValue>\\d+)"],
      },
      explain: true,
    });
    expect(mustExtract(outcome).file.deps[0]?.registryUrls).toEqual(["https://r.example.com/"]);
    expect(JSON.stringify(outcome)).not.toContain("s3cret");
  });
});
