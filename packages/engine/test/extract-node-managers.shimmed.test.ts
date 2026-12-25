import { describe, expect, it } from "vitest";
import { extractDeps } from "../src/index";
import { NODE_MANAGERS } from "../src/node-managers";
import { extractFixture, extractSnapshotPath } from "./extract-cases";
import { caseRequest, NODE_EXTRACT_CASES } from "./extract-node-cases";
import { mustExtract } from "./helpers";

/** The CLI's module graph must reproduce the golden twin's snapshots. */
describe("NODE_MANAGERS (shimmed)", () => {
  it("covers every manager with a fixture", () => {
    expect([...new Set(NODE_EXTRACT_CASES.map((c) => c.manager))].toSorted()).toEqual(
      Object.values(NODE_MANAGERS).flatMap(Object.keys).toSorted(),
    );
  });

  for (const c of NODE_EXTRACT_CASES) {
    it(`extracts ${c.fixture} with ${c.manager}`, async () => {
      const request = { ...caseRequest(c, extractFixture), extraManagers: NODE_MANAGERS };
      const { file, otherFiles } = mustExtract(await extractDeps(request));
      const written = JSON.stringify(otherFiles ? { file, otherFiles } : file, null, 2);
      expect(file.deps.map((dep) => dep.depName)).toEqual(expect.arrayContaining(c.expectDeps));
      expect(written).not.toContain("s3cret");
      await expect(written).toMatchFileSnapshot(extractSnapshotPath(c));
    });
  }
});
