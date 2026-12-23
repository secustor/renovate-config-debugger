import { describe, expect, it } from "vitest";
import { findRe2Incompatibilities, re2UnsupportedSyntax } from "./regex-dialect";

describe("re2UnsupportedSyntax", () => {
  it.each([
    ["a(?=b)", ["lookahead (?="]],
    ["a(?!b)", ["negative lookahead (?!"]],
    ["(?<=a)b", ["lookbehind (?<="]],
    ["(?<!a)b", ["negative lookbehind (?<!"]],
    [String.raw`(['"])x\1`, [String.raw`backreference \1`]],
    [String.raw`(?<q>["'])x\k<q>`, [String.raw`backreference \k<q>`]],
  ])("reports %s", (pattern, syntax) => {
    expect(re2UnsupportedSyntax(pattern)).toEqual(syntax);
  });

  it.each([
    "(?<depName>[^\\s]+?)\\s",
    "(?:a|b)",
    "(?i)a",
    // escaped, or inside a character class: literal text
    String.raw`\(?=x`,
    "[(?=]",
    String.raw`\\1`,
  ])("accepts %s", (pattern) => {
    expect(re2UnsupportedSyntax(pattern)).toEqual([]);
  });
});

it("finds the patterns of a config, and says where they are", () => {
  const found = findRe2Incompatibilities({
    description: ["matches (?=this) in prose"],
    customManagers: [
      { customType: "jsonata", matchStrings: ["a(?=b)"] },
      { customType: "regex", matchStrings: ["fine", "a(?=b)"], versioningTemplate: "regex:(?!x)" },
    ],
    packageRules: [
      { matchPackageNames: ["(?=glob)", "!/^a(?!b)/"], extractVersion: "(?<=v)(?<version>.*)" },
    ],
  });
  expect(found.map(({ path }) => path)).toEqual([
    "customManagers[1].matchStrings[1]",
    "customManagers[1].versioningTemplate",
    "packageRules[0].matchPackageNames[1]",
    "packageRules[0].extractVersion",
  ]);
});
