/**
 * Golden twin of extract.shimmed.test.ts: runs `extractDeps` with REAL
 * renovate modules — the managers read files through the real fs under a
 * temporary `GlobalConfig.localDir` — and writes the file snapshots the
 * shimmed project must reproduce byte-for-byte. The engine's own seeding path
 * (upstream's `writeLocalFile`) materializes each fixture on disk here, the
 * same call that fills the in-memory store in the browser graph.
 */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EXTRACTABLE_MANAGERS,
  extractDeps,
  matchExtractableManagers,
  matchManagersForFile,
  SUPERSEDES_MANAGERS,
} from "../src/index";
import { GlobalConfig } from "../src/renovate-adapter";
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

describe("extractDeps (golden)", () => {
  let dir: string | null = null;

  afterEach(async () => {
    GlobalConfig.reset();
    if (dir !== null) {
      await rm(dir, { recursive: true, force: true });
      dir = null;
    }
  });

  for (const c of EXTRACT_CASES) {
    it(`extracts ${c.fixture} with ${c.manager}`, async () => {
      dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
      GlobalConfig.set({ localDir: dir });
      // The manager is explicit: several managers can claim one filename
      // (pyproject.toml is pep621's, pixi's and poetry's), and a CASE names
      // which parser it is exercising — filename matching has its own tests.
      const outcome = mustExtract(
        await extractDeps({
          fileName: c.fileName,
          content: extractFixture(c.fixture),
          manager: c.manager,
        }),
      );
      expect(outcome.file.manager).toBe(c.manager);
      expect(outcome.file.fileName).toBe(c.fileName);
      const depNames = outcome.file.deps.map((dep) => dep.depName);
      for (const name of c.expectDeps) {
        expect(depNames).toContain(name);
      }
      // every dep is nameable — massageDepNames ran. Filtered rather than
      // guarded so the assertion runs unconditionally: an `expect` inside an
      // `if` silently does nothing when no row reaches it, which for a
      // whole-collection claim is indistinguishable from passing.
      const named = outcome.file.deps.filter((dep) => dep.packageName !== undefined);
      expect(named.map((dep) => dep.depName)).not.toContain(undefined);
      await expect(JSON.stringify(outcome.file, null, 2)).toMatchFileSnapshot(
        extractSnapshotPath(c),
      );
    });
  }

  it("stores every fixture under a name no dependency scanner reads", async () => {
    // A fixture named `go.mod` / `pom.xml` / `Cargo.lock` is indistinguishable
    // from one of THIS repo's own manifests to a scanner walking the tree —
    // osv-scanner reported CVEs against the pinned versions in them. The bytes
    // stay real, the on-disk name carries `.fixture`; extractFixture appends it.
    const root = join(import.meta.dirname, "fixtures", "extract");
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const offenders = entries
      .filter((entry) => entry.isFile() && !entry.name.endsWith(".fixture"))
      .map((entry) => relative(root, join(entry.parentPath, entry.name)));
    expect(offenders).toEqual([]);
    // A suffix only helps a scanner that reads the file. Container scanners
    // glob the NAME, so `Dockerfile.fixture` still warned that its image is
    // unpinned — that one is stored as `container.fixture`, and neither
    // spelling of the name may come back.
    const globbed = entries
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
      .filter((path) => /(docker|container)file/i.test(path));
    expect(globbed).toEqual([]);
  });

  it("matches managers by file pattern, in upstream's order", () => {
    expect(matchManagersForFile("Dockerfile")).toContain("dockerfile");
    expect(matchManagersForFile(".github/workflows/ci.yml")).toContain("github-actions");
    expect(matchManagersForFile("renovate.json")).not.toContain("npm");
  });

  it("attributes a repo walk's paths to the managers that claim them", () => {
    const walk = matchExtractableManagers([
      "README.md",
      "package.json",
      "node_modules/left-pad/package.json",
      ".github/workflows/ci.yml",
      "build.gradle",
    ]);
    // Input order, and only the paths an EXTRACTABLE manager claims — gradle
    // matches but is not in the ledger, so `build.gradle` is not walked. The
    // ignorePaths filter is the caller's, so a vendored manifest still matches.
    expect(walk.files.map((file) => file.path)).toEqual([
      "package.json",
      "node_modules/left-pad/package.json",
      ".github/workflows/ci.yml",
    ]);
    expect(walk.files[0]?.managers).toContain("npm");
    expect(walk.files[2]?.managers).toContain("github-actions");
    // The denominator the Extract phase's "K of N managers" quotes: every
    // manager the walk ASKED, which is a property of the ledger and not of the
    // paths — an empty walk considers exactly as many.
    expect(walk.managersConsidered).toBeGreaterThan(1);
    expect(walk.managersConsidered).toBeLessThanOrEqual(EXTRACTABLE_MANAGERS.length);
    expect(matchExtractableManagers([]).managersConsidered).toBe(walk.managersConsidered);
  });

  it("pins SUPERSEDES_MANAGERS to upstream's supersedesManagers", async () => {
    const { default: managers } = await import("renovate/dist/modules/manager/api.js");
    const upstream = Object.fromEntries(
      EXTRACTABLE_MANAGERS.flatMap((name) => {
        const superseded = managers.get(name)?.supersedesManagers ?? [];
        return superseded.length === 0 ? [] : [[name, superseded]];
      }),
    );
    expect(SUPERSEDES_MANAGERS).toEqual(upstream);
  });

  for (const { name, fileName, content, ...expected } of NPM_FILE_FAILURES) {
    it(`reports ${name}`, async () => {
      dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
      GlobalConfig.set({ localDir: dir });
      expect(await extractDeps({ fileName, content, manager: "npm" })).toMatchObject({
        ok: false,
        ...expected,
        message: expect.stringContaining(expected.message) as string,
      });
    });
  }

  for (const { manager, fileName, content, file, rows } of REGISTRY_CASES) {
    it(`reports the registries of ${manager} without their credentials`, async () => {
      dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
      GlobalConfig.set({ localDir: dir });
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
      dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
      GlobalConfig.set({ localDir: dir });
      const outcome = mustExtract(await extractDeps({ ...file, supportFiles: [support] }));
      expect(outcome.file.deps.map((dep) => dep.registryUrls)).toEqual([registryUrls]);
      expect(JSON.stringify(outcome)).not.toContain("s3cret");
    });
  }

  it("says that npm settings apply without returning them", async () => {
    dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
    GlobalConfig.set({ localDir: dir });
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

  it("reports an honest gap for a matched-but-unmapped manager", async () => {
    dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
    GlobalConfig.set({ localDir: dir });
    // gradle is extractAllPackageFiles-only upstream: matched, not extractable
    const outcome = await extractDeps({
      fileName: "build.gradle",
      content: "dependencies { implementation 'org.slf4j:slf4j-api:2.0.13' }\n",
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      return;
    }
    expect(outcome.reason).toBe("unsupported-manager");
    expect(outcome.matchedManagers).toContain("gradle");
    expect(outcome.message).toContain("not supported in the browser engine");
  });

  it("reports not-supported for a prototype-named manager", async () => {
    const outcome = await extractDeps({
      fileName: "package.json",
      content: "{}",
      manager: "constructor",
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      return;
    }
    expect(outcome.reason).toBe("unsupported-manager");
    expect(outcome.message).toContain("not supported in the browser engine");
  });

  it("reports no-manager for a file nothing claims", async () => {
    const outcome = await extractDeps({ fileName: "notes.md", content: "# notes\n" });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      return;
    }
    expect(outcome.reason).toBe("no-manager");
  });

  it("resolves support files through the same fs the manager reads", async () => {
    dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
    GlobalConfig.set({ localDir: dir });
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
});
