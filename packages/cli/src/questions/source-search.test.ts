import { expect, test } from "vitest";
import { searchSource } from "./source-search";

const FILES = new Map([
  ["dist/modules/platform/gitlab/index.js", "one\ntwo\nthree\nTwo again\nfive"],
  ["dist/modules/platform/gitlab/utils.js", "two"],
  ["dist/workers/index.js", `two${"x".repeat(1_000)}`],
]);

const search = (question: Parameters<typeof searchSource>[2]) =>
  searchSource(FILES, "1.2.3", question);

test("names version, file and line, and counts what the limit left out", () => {
  const answer = search({ pattern: "^two", limit: 2 });
  expect(answer).toMatchObject({ filesSearched: 3, matchingLines: 3 });
  expect(answer.matches).toEqual([
    { file: "renovate@1.2.3/dist/modules/platform/gitlab/index.js", line: 2, text: "two" },
    { file: "renovate@1.2.3/dist/modules/platform/gitlab/utils.js", line: 1, text: "two" },
  ]);
  expect(answer.note).toContain("may differ");
});

test("context never shows a line twice", () => {
  const { matches } = search({ pattern: "two", ignoreCase: true, context: 1, path: "index.js" });
  expect(matches.map(({ line, text }) => [line, text.slice(0, 30)])).toEqual([
    [1, "one\ntwo\nthree"],
    [4, "Two again\nfive"],
    [1, `two${"x".repeat(27)}`],
  ]);
  expect(matches[2]?.text.length).toBeLessThan(500);
});

const count = (path: string) => search({ pattern: ".", path }).filesSearched;

test("filters by part of the path, by glob and by the repository's source path", () => {
  expect(count("platform/gitlab")).toBe(2);
  expect(count("modules/**/*.js")).toBe(2);
  expect(count("dist/*/index.js")).toBe(1);
  expect(count("lib/modules/platform/gitlab/utils.ts")).toBe(1);
});

test("a path outside the package matches nothing", () => {
  for (const path of ["../../../etc/passwd", "/etc/passwd", "**/../../*"]) {
    expect(search({ pattern: ".", path })).toMatchObject({ filesSearched: 0, matches: [] });
  }
  expect(search({ pattern: ".", path: "/etc" }).note).toContain("No file matches `path`");
});

test("stops a regex that backtracks forever, and explains an invalid one", () => {
  const files = new Map([["dist/a.js", `${"a".repeat(60)}b`]]);
  expect(() => searchSource(files, "1.2.3", { pattern: "^(a+)+$" })).toThrow("simpler `pattern`");
  expect(() => search({ pattern: "(" })).toThrow("not a valid regular expression");
});
