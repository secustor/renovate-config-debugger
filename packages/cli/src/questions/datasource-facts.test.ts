import { describe, expect, test } from "vitest";
import { askDatasourceFacts, datasourceLimitNotes } from "./datasource-facts";

describe("askDatasourceFacts", () => {
  test("states what a datasource delivers, inherited members included", async () => {
    expect(await askDatasourceFacts("java-version")).toMatchObject({
      releaseTimestamps: "no",
      osvEcosystem: null,
      registryNote: expect.stringContaining("oracle-graalvm") as unknown,
    });
    expect(await askDatasourceFacts("clojure")).toMatchObject({
      releaseTimestamps: "yes",
      osvEcosystem: "Maven",
      registryStrategy: "merge",
    });
  });

  test("a custom datasource depends on its transform", async () => {
    const facts = await askDatasourceFacts("custom.mine");
    expect(facts).toMatchObject({ datasource: "custom.mine", releaseTimestamps: "depends" });
  });

  test("an unknown name is an error naming the closest one", async () => {
    await expect(askDatasourceFacts("git-tag")).rejects.toThrow("closest: git-tags");
    await expect(askDatasourceFacts("zzzz")).rejects.toThrow("it has: ");
  });
});

describe("datasourceLimitNotes", () => {
  const aged = { minimumReleaseAge: "3 days", minimumReleaseAgeBehaviour: "timestamp-required" };

  test("minimumReleaseAge without timestamps", async () => {
    const [required] = await datasourceLimitNotes("java-version", aged);
    expect(required).toMatch(/gives no release timestamps.*stays pending/);
    const optional = { ...aged, minimumReleaseAgeBehaviour: "timestamp-optional" };
    expect((await datasourceLimitNotes("java-version", optional))[0]).toContain("does not hold");
    expect((await datasourceLimitNotes("git-tags", aged))[0]).toContain("does not always give");
    expect(await datasourceLimitNotes("node-version", aged)).toEqual([]);
    expect(await datasourceLimitNotes("java-version", { minimumReleaseAge: "0 days" })).toEqual([]);
  });

  test("OSV alerts for a datasource OSV does not cover", async () => {
    const osv = { osvVulnerabilityAlerts: true };
    expect((await datasourceLimitNotes("docker", osv))[0]).toContain("cannot raise an alert");
    expect((await datasourceLimitNotes("github-tags", osv))[0]).toContain('"actions"');
    expect(await datasourceLimitNotes("maven", osv)).toEqual([]);
    expect(await datasourceLimitNotes("docker", {})).toEqual([]);
    expect(await datasourceLimitNotes(undefined, osv)).toEqual([]);
  });
});
