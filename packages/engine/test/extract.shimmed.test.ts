/**
 * Shimmed twin of extract.node.test.ts: the exact module graph the browser
 * bundle uses — managers read through the in-memory shims/fs.ts store, the
 * datasource classes load over the http/git/aws stubs — and the output must
 * match the golden project's file snapshots byte-for-byte, proving the shims
 * do not alter extraction behavior.
 */
import { describe, expect, it } from "vitest";
import { EXTRACTABLE_MANAGERS, extractDeps, matchExtractableManagers } from "../src/index";
import {
  EXTRACT_CASES,
  extractFixture,
  extractSnapshotPath,
  NPM_FILE_FAILURES,
  REGISTRY_CASES,
  SUPPORT_REGISTRY_CASES,
} from "./extract-cases";
import { must, mustExtract } from "./helpers";
import { WALK_CASES } from "./walk-cases";

describe("extractDeps (shimmed)", () => {
  it("covers every mapped manager with a fixture", () => {
    expect([...new Set(EXTRACT_CASES.map((c) => c.manager))].toSorted()).toEqual(
      EXTRACTABLE_MANAGERS.toSorted(),
    );
  });

  for (const c of EXTRACT_CASES) {
    it(`extracts ${c.fixture} with ${c.manager}, byte-identical to golden`, async () => {
      // Explicit manager, as in the golden twin: a case names the parser it
      // exercises; several managers can claim the same filename.
      const outcome = mustExtract(
        await extractDeps({
          fileName: c.fileName,
          content: extractFixture(c.fixture),
          manager: c.manager,
        }),
      );
      await expect(JSON.stringify(outcome.file, null, 2)).toMatchFileSnapshot(
        extractSnapshotPath(c),
      );
    });
  }

  for (const { name, fileName, content, ...expected } of NPM_FILE_FAILURES) {
    it(`reports ${name}`, async () => {
      expect(await extractDeps({ fileName, content, manager: "npm" })).toMatchObject({
        ok: false,
        ...expected,
        message: expect.stringContaining(expected.message) as string,
      });
    });
  }

  for (const { manager, fileName, content, file, rows } of REGISTRY_CASES) {
    it(`reports the registries of ${manager} without their credentials`, async () => {
      const outcome = mustExtract(await extractDeps({ fileName, content, manager }));
      expect(outcome.file).toMatchObject(file);
      expect(
        Object.fromEntries(
          outcome.file.deps.map(({ depName = "", registryUrls, registryUrlsFrom }) => [
            depName,
            { registryUrls, ...(registryUrlsFrom && { registryUrlsFrom }) },
          ]),
        ),
      ).toEqual(rows);
      expect(JSON.stringify(outcome)).not.toContain("s3cret");
    });
  }

  for (const { support, registryUrls, ...file } of SUPPORT_REGISTRY_CASES) {
    it(`strips the credentials of a registry that ${support.fileName} sets`, async () => {
      const outcome = mustExtract(await extractDeps({ ...file, supportFiles: [support] }));
      expect(outcome.file.deps.map((dep) => dep.registryUrls)).toEqual([registryUrls]);
      expect(outcome.supportFilesRead).toEqual([support.fileName]);
      expect(JSON.stringify(outcome)).not.toContain("s3cret");
    });
  }

  it("says that npm settings apply without returning them", async () => {
    const outcome = mustExtract(
      await extractDeps({
        fileName: "package.json",
        content: extractFixture("package.json"),
        supportFiles: [{ fileName: ".npmrc", content: "//r.example.com/:_authToken=s3cret\n" }],
      }),
    );
    expect(outcome.file.npmrc).toBe("present");
    expect(JSON.stringify(outcome)).not.toContain("s3cret");
  });

  for (const c of WALK_CASES) {
    it(`walk: ${c.name}`, () => {
      const walk = matchExtractableManagers(c.paths, c.opts);
      expect(Object.fromEntries(walk.files.map((file) => [file.path, file.managers]))).toEqual(
        c.expect,
      );
    });
  }

  it("round-trips support files through the in-memory fs store", async () => {
    const outcome = mustExtract(
      await extractDeps({
        fileName: "Cargo.toml",
        content: extractFixture("Cargo.toml"),
        supportFiles: [{ fileName: "Cargo.lock", content: extractFixture("Cargo.lock") }],
      }),
    );
    const serde = must(
      outcome.file.deps.find((dep) => dep.depName === "serde"),
      "a serde dep",
    );
    expect(serde.lockedVersion).toBe("1.0.203");
  });

  it("resets the memory cache and file store between extractions", async () => {
    // github-actions memoizes its lockfile read under a fixed memory-cache
    // key; an UNPARSEABLE lock marks every action dep digestManagedExternally.
    // The path is upstream's fixed `actionsLockFile`, not a workflow sibling.
    const withLock = mustExtract(
      await extractDeps({
        fileName: ".github/workflows/ci.yml",
        content: extractFixture("ci.yml"),
        supportFiles: [{ fileName: ".github/workflows/actions.lock", content: "not json" }],
      }),
    );
    const flagged = withLock.file.deps.filter(
      (dep) => (dep as { digestManagedExternally?: boolean }).digestManagedExternally,
    );
    expect(flagged.length).toBeGreaterThan(0);

    // Without the support file the flag must be gone — a stale memoized
    // lockfile promise (or a stale store) would keep it.
    const withoutLock = mustExtract(
      await extractDeps({
        fileName: ".github/workflows/ci.yml",
        content: extractFixture("ci.yml"),
      }),
    );
    for (const dep of withoutLock.file.deps) {
      expect(
        (dep as { digestManagedExternally?: boolean }).digestManagedExternally,
      ).toBeUndefined();
    }
  });
});
