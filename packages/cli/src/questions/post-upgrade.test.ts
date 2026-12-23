import { describe, expect, test } from "vitest";
import { postUpgradeNotes } from "./post-upgrade";

const tasks = (...commands: string[]) => ({ postUpgradeTasks: { commands } });

describe("postUpgradeNotes", () => {
  test("says to remove the slashes from an entry written /…/", () => {
    const [note] = postUpgradeNotes(tasks("echo hi"), { allowedCommands: ["/^echo hi$/"] });
    expect(note).toContain("`echo hi` matches no allowedCommands entry");
    expect(note).toContain("Remove the slashes from `/^echo hi$/`");
  });

  test("reads rules and blocks, skipping allowed, templated and empty commands", () => {
    const config = {
      packageRules: [tasks("make build", "echo {{depName}}", "")],
      major: tasks("rm -rf dist"),
    };
    const notes = postUpgradeNotes(config, { allowedCommands: ["^make ", "("] });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("rm -rf dist");
    expect(notes[0]).not.toContain("slashes");
  });

  test("says nothing without a global config", () => {
    expect(postUpgradeNotes(tasks("echo hi"), undefined)).toEqual([]);
  });
});
