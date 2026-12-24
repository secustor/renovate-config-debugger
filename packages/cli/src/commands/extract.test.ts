import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { fixture, runCli, runJson } from "../../test/harness";

/**
 * Roadmap 078's CLI half. Fixtures are stored under a name no dependency
 * scanner reads (`*.fixture`, the engine's own extraction suite convention)
 * and materialized here under the REAL filename `extract` matches on — a
 * `package.json` or `build.gradle` living in this repo's own tree would be
 * indistinguishable from one of its manifests to a scanner walking it.
 */

let dir: string | null = null;

afterEach(async () => {
  vi.restoreAllMocks();
  if (dir !== null) {
    await rm(dir, { recursive: true, force: true });
    dir = null;
  }
});

async function materialize(fixtureName: string, realName: string): Promise<string> {
  const content = await readFile(fixture(`extract/${fixtureName}.fixture`), "utf8");
  dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
  const path = join(dir, realName);
  await writeFile(path, content, "utf8");
  return path;
}

/** The first section's notes for a file with throwaway content. */
async function notesFor(fileName: string, ...flags: string[]): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
  const path = join(dir, fileName);
  await writeFile(path, "x", "utf8");
  const run = await runJson<{ results: { notes?: string[] }[] }>([
    "extract",
    path,
    ...flags,
    "--format",
    "json",
  ]);
  expect(run.code).toBe(1);
  return (run.payload.results[0]?.notes ?? []).join("\n");
}

describe("extract", () => {
  test("auto-matches the manager by filename and reports its deps", async () => {
    const path = await materialize("package.json", "package.json");
    const run = await runJson<{
      fileName: string;
      matchedManagers: string[];
      results: { ok: boolean; file?: { manager: string; deps: { depName: string }[] } }[];
    }>(["extract", path, "--format", "json"]);
    expect(run.code).toBe(0);
    expect(run.payload.matchedManagers).toContain("npm");
    expect(run.payload.results).toHaveLength(1);
    const [result] = run.payload.results;
    expect(result?.ok).toBe(true);
    expect(result?.file?.manager).toBe("npm");
    expect(result?.file?.deps.map((dep) => dep.depName)).toContain("react");
  });

  test("pretty output lists depName, currentValue, datasource and depType", async () => {
    const path = await materialize("package.json", "package.json");
    const run = await runCli(["extract", path]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("npm — 2 dependencies in ");
    // One ROW, all four columns in order — `toContain("npm")` would be
    // satisfied by the manager heading alone and prove nothing about the row.
    expect(run.stdout).toMatch(/^\s+react\s+17\.0\.0\s+npm\s+dependencies$/m);
    expect(run.stdout).toMatch(/^\s+vitest\s+1\.0\.0\s+npm\s+devDependencies$/m);
  });

  test("several managers claiming one filename all run and are all reported", async () => {
    const path = await materialize("pyproject.toml", "pyproject.toml");
    const run = await runJson<{
      matchedManagers: string[];
      results: { ok: boolean; file?: { manager: string } }[];
    }>(["extract", path, "--format", "json"]);
    // pyproject.toml is pep621's, pixi's and poetry's.
    expect(run.payload.matchedManagers).toEqual(
      expect.arrayContaining(["pep621", "pixi", "poetry"]),
    );
    expect(run.payload.results.length).toBeGreaterThanOrEqual(3);
    const pep621 = run.payload.results.find((r) => r.ok && r.file?.manager === "pep621");
    expect(pep621?.ok).toBe(true);
  });

  test("marks the rows Renovate drops because poetry supersedes pep621", async () => {
    const path = await materialize("poetry.pyproject.toml", "pyproject.toml");
    interface Payload {
      results: { ok: boolean; manager: string; supersededBy?: string; notes?: string[] }[];
    }
    const all = await runJson<Payload>(["extract", path, "--format", "json"]);
    const of = (name: string) => all.payload.results.find((r) => r.manager === name);
    expect(of("pep621")).toMatchObject({ ok: true, supersededBy: "poetry" });
    expect(of("pep621")?.notes?.join()).toContain('`matchManagers: ["pep621"]` matches nothing');
    expect(of("poetry")?.supersededBy).toBeUndefined();
    expect(of("poetry")?.notes?.join()).toContain("uv.lock");

    // Forcing pep621 must not hide that its rows are dropped.
    const forced = await runJson<Payload>([
      "extract",
      path,
      "--manager",
      "pep621",
      "--format",
      "json",
    ]);
    expect(forced.payload.results).toHaveLength(1);
    expect(forced.payload.results[0]).toMatchObject({ manager: "pep621", supersededBy: "poetry" });

    const pretty = await runCli(["extract", path]);
    expect(pretty.stdout).toMatch(/^pep621 — .* — superseded by poetry$/m);
  });

  test("reports the file's registry, without its credentials, in both formats", async () => {
    const path = await materialize("poetry-source.pyproject.toml", "pyproject.toml");
    const json = await runCli(["extract", path, "--manager", "poetry", "--format", "json"]);
    expect(json.stdout).toContain('"registryUrlsFrom": "file"');
    const pretty = await runCli(["extract", path]);
    expect(pretty.stdout).toContain("registries of this file: https://pypi.example.com/simple");
    expect(json.stdout + pretty.stdout).not.toContain("s3cret");
  });

  test("names the unread files that could hold a registry", async () => {
    const path = await materialize("package.json", "package.json");
    const run = await runCli(["extract", path]);
    expect(run.stdout).toContain("for Renovate too: .npmrc, .yarnrc");
  });

  test("names both spellings of the cargo config", async () => {
    const path = await materialize("Cargo.toml", "Cargo.toml");
    const run = await runCli(["extract", path]);
    expect(run.stdout).toContain("for Renovate too: .cargo/config, .cargo/config.toml.");
  });

  test("--file adds a lock file, which can decide whose rows Renovate keeps", async () => {
    const path = await materialize("package.json", "package.json");
    const lock = join(path, "..", "bun.lock");
    await writeFile(lock, "{}", "utf8");
    vi.spyOn(process, "cwd").mockReturnValue(join(path, ".."));
    const run = await runCli(["extract", path, "--file", lock]);
    expect(run.stdout).toMatch(/^npm — .* in package\.json — superseded by bun$/m);
    expect(run.stdout).toContain("Because of bun.lock, Renovate drops these npm rows");
  });

  test("a package.json says that bun or deno can take it over", async () => {
    const path = await materialize("package.json", "package.json");
    const run = await runCli(["extract", path]);
    expect(run.stdout).toContain("take this file over from npm: bun, when a bun.lock");
  });

  test("prints the rows that belong to the other files", async () => {
    const path = await materialize("build.gradle", "build.gradle");
    await writeFile(path, 'dependencies { implementation "a.b:c:$v" }\n', "utf8");
    const properties = join(path, "..", "gradle.properties");
    await writeFile(properties, "v=1.2.3\n", "utf8");
    vi.spyOn(process, "cwd").mockReturnValue(join(path, ".."));
    const run = await runCli(["extract", path, "--file", properties]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("found no dependencies in build.gradle; it lists some under");
    expect(run.stdout).toMatch(/^ {2}in gradle\.properties:\n\s+a\.b:c\s+1\.2\.3\s+maven/m);
  });

  test("--manager forces one, the only door for a pattern-less manager", async () => {
    const path = await materialize("deployment.yaml", "k8s-deployment.yaml");
    const run = await runJson<{
      matchedManagers: string[];
      requestedManager: string;
      results: { ok: boolean; file?: { manager: string; deps: { depName: string }[] } }[];
    }>(["extract", path, "--manager", "kubernetes", "--format", "json"]);
    expect(run.code).toBe(0);
    // kubernetes ships empty managerFilePatterns — never matched by filename.
    expect(run.payload.matchedManagers).not.toContain("kubernetes");
    expect(run.payload.requestedManager).toBe("kubernetes");
    const [result] = run.payload.results;
    expect(result?.ok).toBe(true);
    expect(result?.file?.manager).toBe("kubernetes");
    expect(result?.file?.deps.map((dep) => dep.depName)).toContain("nginx");
  });

  test("no manager matches the filename and none was forced", async () => {
    const path = await materialize("notes.md", "notes.md");
    const run = await runCli(["extract", path]);
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("no manager");
    expect(run.stdout).toContain("notes.md");
  });

  test("a matched-but-unmapped manager reports the engine's own gap, not a guess", async () => {
    const path = await materialize("build.gradle", "main.tf");
    const run = await runJson<{
      matchedManagers: string[];
      results: { ok: boolean; message?: string }[];
    }>(["extract", path, "--format", "json"]);
    expect(run.code).toBe(1);
    expect(run.payload.matchedManagers).toContain("terraform");
    expect(run.payload.results[0]?.ok).toBe(false);
    expect(run.payload.results[0]?.message).toContain("not supported in the browser engine");
  });

  test("a manager it cannot run says so, and how to get the names instead", async () => {
    const notes = await notesFor("main.tf");
    expect(notes).toContain("This tool cannot run terraform; Renovate can.");
    expect(notes).toContain("LOG_LEVEL=debug renovate --platform=local --dry-run=extract");
    expect(notes).toContain("gitlab.com/group/name/provider");
  });

  test.each([
    ["flake.nix", "nix"],
    [".gitmodules", "git-submodules"],
  ])("%s is claimed by a manager that is disabled by default", async (fileName, manager) => {
    expect(await notesFor(fileName)).toContain(`${manager} is disabled by default`);
  });

  test("a manager Renovate does not have is not passed off as one it can run", async () => {
    const notes = await notesFor("main.tf", "--manager", "opentofu");
    expect(notes).toContain('has no manager named "opentofu"');
    expect(notes).not.toContain("Renovate can.");
  });

  test("a custom manager needs its block", async () => {
    expect(await notesFor("main.tf", "--manager", "regex")).toContain("`customManagers` block");
  });

  describe("--config", () => {
    interface Payload {
      fileSelection: { selected: boolean; ignoredBy: string[] };
      claims: { manager: string; customManager?: number; notRunBecause: string[] }[];
      results: {
        ok: boolean;
        reason?: string;
        message?: string;
        manager?: string;
        customManager?: number;
        notes?: string[];
        file?: { deps: { depName: string; replaceString?: string; dep?: unknown }[] };
      }[];
    }

    /** `extract <file> --config <config>` for a file with `content`. */
    async function withConfig(
      config: Record<string, unknown>,
      fileName: string,
      content: string,
      ...flags: string[]
    ) {
      dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
      const configPath = join(dir, "renovate.json");
      await writeFile(configPath, JSON.stringify(config), "utf8");
      await writeFile(join(dir, fileName), content, "utf8");
      return runJson<Payload>([
        "extract",
        join(dir, fileName),
        "--config",
        configPath,
        "--format",
        "json",
        ...flags,
      ]);
    }

    const BLOCK = {
      customType: "regex",
      managerFilePatterns: ["/versions\\.txt$/"],
      matchStrings: ["(?<depName>\\w+)=(?<currentValue>\\d+)"],
      datasourceTemplate: "docker",
    };

    test("runs the config's custom managers, one section per claiming block", async () => {
      const other = { ...BLOCK, managerFilePatterns: ["/other/"] };
      const run = await withConfig(
        {
          customManagers: [
            other,
            BLOCK,
            { ...BLOCK, matchStrings: ["absent(?<depName>a)(?<currentValue>b)"] },
          ],
        },
        "versions.txt",
        "node=20\n",
      );
      expect(run.code).toBe(0);
      expect(run.payload.claims.map((claim) => claim.notRunBecause)).toEqual([
        ["no-pattern-match"],
        [],
        [],
      ]);
      expect(run.payload.results.map(({ ok, customManager }) => [ok, customManager])).toEqual([
        [true, 1],
        [false, 2],
      ]);
      expect(run.payload.results[0]?.file?.deps[0]).toMatchObject({
        depName: "node",
        replaceString: "node=20",
        dep: { manager: "custom.regex", depName: "node", packageName: "node", currentValue: "20" },
      });
      expect(run.payload.results[1]?.notes).toEqual([
        "The block runs on this file, but its matchStrings extract nothing from it.",
        "matchStrings[0] matches nothing in the file",
      ]);
    });

    test("applies ignorePaths and managerFilePatterns, and says which entry decided", async () => {
      const ignored = await withConfig({ ignorePaths: ["**/package.json"] }, "package.json", "{}");
      expect(ignored.code).toBe(1);
      expect(ignored.payload.fileSelection).toMatchObject({
        selected: false,
        ignoredBy: ["**/package.json"],
      });
      expect(ignored.payload.results).toMatchObject([
        {
          ok: false,
          reason: "not-selected",
          message: expect.stringContaining("ignorePaths") as string,
        },
      ]);

      const added = await withConfig(
        { npm: { managerFilePatterns: ["/deps\\.json$/"] } },
        "deps.json",
        '{"dependencies":{"react":"17.0.0"}}',
      );
      expect(added.payload.results).toMatchObject([{ ok: true, manager: "npm" }]);
    });

    test("does not call rows superseded by a manager the config disables", async () => {
      const content = await readFile(fixture("extract/poetry.pyproject.toml.fixture"), "utf8");
      const run = await withConfig({ poetry: { enabled: false } }, "pyproject.toml", content);
      const pep621 = run.payload.results.find((section) => section.manager === "pep621");
      expect(pep621).toMatchObject({ ok: true });
      expect(pep621).not.toHaveProperty("supersededBy");
      expect(run.payload.claims).toContainEqual(
        expect.objectContaining({ manager: "poetry", notRunBecause: ["manager-disabled"] }),
      );
    });

    test("a forced manager says when the config would not run it", async () => {
      const run = await withConfig(
        { enabledManagers: ["regex"] },
        "package.json",
        '{"dependencies":{"react":"17.0.0"}}',
        "--manager",
        "npm",
      );
      const notes = run.payload.results[0]?.notes ?? [];
      expect(notes.join()).toContain("`enabledManagers` does not list the manager");
      expect(notes.join()).not.toContain("take this file over");
    });

    test("matches a path below the current directory relative to it", async () => {
      dir = await mkdtemp(join(tmpdir(), "rcd-extract-"));
      const configPath = join(dir, "renovate.json");
      await writeFile(configPath, '{"ignorePaths":["package.json"]}', "utf8");
      const run = await runJson<Payload & { fileName: string }>([
        "extract",
        join(process.cwd(), "package.json"),
        "--config",
        configPath,
        "--format",
        "json",
      ]);
      expect(run.payload.fileName).toBe("package.json");
      expect(run.payload.fileSelection.ignoredBy).toEqual(["package.json"]);
    });

    test("exits 2 on a config Renovate would refuse", async () => {
      const run = await withConfig({ nonsense: 1 }, "package.json", "{}");
      expect(run.code).toBe(2);
    });
  });

  test("an unreadable file is a clear IO error", async () => {
    const run = await runCli(["extract", "/no/such/file/package.json"]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("cannot read file");
  });

  test("no file named is an error", async () => {
    const run = await runCli(["extract"]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("name a file");
  });

  /** A second file used to be dropped in silence, so the exit code reported
   *  the first file's extraction over one that was never read. */
  test("a second file is an error naming it, not a silent one-file extraction", async () => {
    const path = await materialize("package.json", "package.json");
    const run = await runCli(["extract", path, "other/package.json"]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("does not take");
    expect(run.stderr).toContain("other/package.json");
  });

  test("--help documents the pattern-less-manager door", async () => {
    const run = await runCli(["extract", "--help"]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("--manager");
    expect(run.stdout).toContain("pattern-less manager");
  });
});
