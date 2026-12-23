import { runPipeline } from "@renovate-config-debugger/engine";
import { describe, expect, test } from "vitest";
import {
  closestDatasources,
  datasourceNameNotes,
  dependencyDatasourceNotes,
} from "./datasource-names";

async function notesFor(config: Record<string, unknown>, globalConfig?: Record<string, unknown>) {
  const input = { fileName: "renovate.json", content: JSON.stringify(config), globalConfig };
  return datasourceNameNotes(await runPipeline(input), input);
}

describe("datasourceNameNotes", () => {
  test("names the option, the effect and the closest real datasource", async () => {
    const notes = await notesFor({
      customManagers: [
        {
          customType: "regex",
          managerFilePatterns: ["/^x$/"],
          matchStrings: ["(?<currentValue>.*)"],
          depNameTemplate: "x",
          datasourceTemplate: "git-tag",
        },
      ],
      packageRules: [{ matchDatasources: ["dokcer"], overrideDatasource: "github-release" }],
    });
    expect(notes).toHaveLength(3);
    expect(notes.join("\n")).toMatch(/"git-tag" \(datasourceTemplate\).*Closest: git-tags\./);
    expect(notes.join("\n")).toMatch(/"dokcer" \(matchDatasources\).*matches nothing/);
    expect(notes.join("\n")).toMatch(/"github-release" \(overrideDatasource\)/);
  });

  test("skips patterns, templates, custom datasources and names in another case", async () => {
    const matchDatasources = ["git*", "/^nope$/", "!nope", "custom.mine", "Docker"];
    expect(
      await notesFor({
        packageRules: [
          { matchDatasources, labels: ["x"] },
          { matchDepNames: ["x"], overrideDatasource: "{{depName}}" },
        ],
      }),
    ).toEqual([]);
  });

  test("checks the global layer too", async () => {
    const packageRules = [{ matchDatasources: ["nope-nope"], labels: ["x"] }];
    expect(await notesFor({}, { packageRules })).toHaveLength(1);
  });
});

test("a name that resembles nothing gets no suggestion", () => {
  expect(closestDatasources("github-actions-workflow")).toEqual([]);
  expect(dependencyDatasourceNotes("zzz")[0]).not.toContain("Closest");
  expect(dependencyDatasourceNotes("docker")).toEqual([]);
  expect(dependencyDatasourceNotes(undefined)).toEqual([]);
});
