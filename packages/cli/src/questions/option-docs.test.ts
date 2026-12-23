import { getOptionIndex } from "@renovate-config-debugger/engine";
import { describe, expect, test } from "vitest";
import { askOptionDocs, collapseManagers } from "./option-docs";

async function docOf(name: string, full = false) {
  const answer = await askOptionDocs({ name, full, transport: "mcp" });
  if (answer.kind !== "option") {
    throw new Error("expected one option");
  }
  return answer.doc;
}

describe("askOptionDocs", () => {
  test("the documentation comes before the option table's facts", async () => {
    const doc = await docOf("minimumGroupSize");
    expect(doc.documentation).toContain("always wait until both upgrades are available");
    const keys = Object.keys(doc);
    expect(keys.indexOf("documentation")).toBeLessThan(keys.indexOf("placement"));
  });

  test("a nested option gets its own text; one documented twice gets both, labelled", async () => {
    expect((await docOf("matchHost")).documentation).toBeTruthy();
    const { documentation } = await docOf("matchStrings");
    expect(documentation).toContain("### bumpVersions.matchStrings");
    expect(documentation).toContain("### customManagers.matchStrings");
  });

  test("a long text is cut with whole code blocks, and says so", async () => {
    const cut = await docOf("hostRules");
    expect(cut.documentationNote).toContain("`full: true`");
    expect((cut.documentation?.match(/^\s*```/gm)?.length ?? 0) % 2).toBe(0);
    const full = await docOf("hostRules", true);
    expect(full.documentation?.startsWith(cut.documentation ?? "-")).toBe(true);
    expect(full.documentationNote).toBeUndefined();
  });

  test("an option the docs do not describe says so", async () => {
    const doc = await docOf("commitMessage");
    expect(doc.documentation).toBeUndefined();
    expect(doc.documentationNote).toContain("no text on this option");
  });

  test("search ranks names above text and says what it left out", async () => {
    const answer = await askOptionDocs({ name: "automerge", search: true, transport: "mcp" });
    const matches = answer.kind === "search" ? answer.matches : [];
    const where = matches.map((match) => match.matchedIn);
    expect(where[0]).toBe("name");
    expect(where.lastIndexOf("name")).toBeLessThan(where.indexOf("description"));
    expect(where.lastIndexOf("description")).toBeLessThan(where.indexOf("documentation"));
    const broad = await askOptionDocs({ name: "branch", search: true, transport: "mcp" });
    expect(broad).toMatchObject({ notes: [expect.stringContaining("more options")] });
  });
});

test("a placement that covers every manager names them once", () => {
  const { options } = getOptionIndex();
  const placement = options.get("enabled")?.placement ?? { kind: "unrestricted" };
  const collapsed = collapseManagers(placement);
  expect(JSON.stringify(collapsed)).toContain("(every manager block)");
  expect(JSON.stringify(collapsed)).toContain("packageRules");
  expect(JSON.stringify(collapsed).length).toBeLessThan(400);
});
