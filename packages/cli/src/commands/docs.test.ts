import { describe, expect, test } from "vitest";
import { runCli, runJson } from "../../test/harness";

describe("docs", () => {
  test("an option's metadata for the pinned Renovate", async () => {
    const run = await runJson<{
      name: string;
      url: string;
      renovateVersion: string;
      optionsSourceUrl: string;
      isContainer: boolean;
      childOptions: string[];
      placement: { kind: string };
    }>(["docs", "packageRules", "--format", "json"]);
    expect(run.code).toBe(0);
    const doc = run.payload;
    expect(doc.name).toBe("packageRules");
    expect(doc.url).toContain("docs.renovatebot.com");
    expect(doc.renovateVersion).toMatch(/^\d+\./);
    // Version-pinned, unlike `url` — docs.renovatebot.com serves latest.
    expect(doc.optionsSourceUrl).toContain(`renovate/v/${doc.renovateVersion}`);
    expect(doc.isContainer).toBe(true);
    expect(doc.childOptions).toContain("matchPackageNames");
    // upstream scopes it (repo, packageRule, manager, …), so it is restricted
    expect(doc.placement.kind).toBe("restricted");
  });

  test("pretty output names the version and says where the option may go", async () => {
    const run = await runCli(["docs", "description"]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("— Renovate ");
    expect(run.stdout).toContain("placement: no restriction");
  });

  test("the official documentation text comes with the metadata, cut unless --full", async () => {
    const short = await runCli(["docs", "allowedCommands"]);
    expect(short.stdout).toContain("^tslint --fix$");
    const cut = await runCli(["docs", "hostRules"]);
    expect(cut.stdout).toContain("`--full` returns all of it");
    const full = await runCli(["docs", "hostRules", "--full"]);
    expect(full.stdout).not.toContain("returns all of it");
    expect(full.stdout.length).toBeGreaterThan(cut.stdout.length);
  });

  test("--search lists candidates", async () => {
    const run = await runJson<{ matches: { name: string }[]; optionsSourceUrl: string }>([
      "docs",
      "matchPackage",
      "--search",
      "--format",
      "json",
    ]);
    expect(run.code).toBe(0);
    const found = run.payload;
    expect(found.matches.map((m) => m.name)).toContain("matchPackageNames");
    expect(found.optionsSourceUrl).toContain("renovate/v/");
  });

  test("--search counts against the pinned version's option table", async () => {
    const run = await runCli(["docs", "matchPackage", "--search"]);
    expect(run.code).toBe(0);
    expect(run.stdout).toMatch(
      /^\d+ of \d+ options in Renovate \d+\.\d+\.\d+ match "matchPackage"/,
    );
  });

  test("--search also finds text, below the names, and says where it matched", async () => {
    const run = await runCli(["docs", "tslint --fix", "--search"]);
    expect(run.stdout).toMatch(/allowedCommands .*\(in its documentation\)/);
  });

  test("--datasource answers about a datasource", async () => {
    const run = await runCli(["docs", "docker", "--datasource"]);
    expect(run.stdout).toContain("releaseTimestamps: yes");
    expect(run.stdout).toContain("osvEcosystem: null");
    expect((await runCli(["docs", "git-tag", "--datasource"])).stderr).toContain("git-tags");
  });

  test("--help states the version-history ceiling rather than leaving a gap", async () => {
    const run = await runCli(["docs", "--help"]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("no per-option version history");
  });

  test("an option that does not exist points at --search", async () => {
    const run = await runCli(["docs", "nopeNotAnOption"]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("--search");
  });

  /** A second option name used to be dropped in silence, so `docs a b`
   *  answered about `a` alone and exited 0 — the first name read as the answer. */
  test("a second option name is an error naming it, not a silently answered first", async () => {
    const run = await runCli(["docs", "packageRules", "matchDepNames"]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("does not take");
    expect(run.stderr).toContain("matchDepNames");
  });

  test.each(["--search", "--full"])(
    "--datasource rejects %s, which it would ignore",
    async (flag) => {
      const run = await runCli(["docs", "npm", "--datasource", flag]);
      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain(`${flag} is for options`);
    },
  );
});
