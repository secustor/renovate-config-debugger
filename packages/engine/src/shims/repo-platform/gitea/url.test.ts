import { describe, expect, it } from "vitest";
import { giteaContentUrl, giteaRepoUrl, giteaTreeUrl } from "./url";

describe("gitea URL builders", () => {
  it("encodes the repo per segment and omits a missing ref", () => {
    expect(giteaContentUrl("https://gitea.com/", "o/r", "a%2Fb.json")).toBe(
      "https://gitea.com/api/v1/repos/o/r/contents/a%2Fb.json",
    );
    expect(giteaRepoUrl("https://gitea.com/", "o/r")).toBe("https://gitea.com/api/v1/repos/o/r");
  });

  it("builds one page of the recursive tree URL", () => {
    expect(giteaTreeUrl("https://gitea.com/", "o/r", "feat/x", 2, 1000)).toBe(
      "https://gitea.com/api/v1/repos/o/r/git/trees/feat%2Fx?recursive=true&page=2&per_page=1000",
    );
  });
});
