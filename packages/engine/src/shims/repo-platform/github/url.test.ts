import { describe, expect, it } from "vitest";
import { githubContentUrl, githubTreeUrl } from "./url";

describe("github URL builders", () => {
  it("encodes the repo per segment and the ref as a query component", () => {
    expect(githubContentUrl("https://api.github.com/", "o r/repo", ".github/x.json", "v1/2")).toBe(
      "https://api.github.com/repos/o%20r/repo/contents/.github/x.json?ref=v1%2F2",
    );
  });

  it("builds the recursive tree URL", () => {
    expect(githubTreeUrl("https://api.github.com/", "o/r", "feat/x")).toBe(
      "https://api.github.com/repos/o/r/git/trees/feat%2Fx?recursive=1",
    );
  });
});
