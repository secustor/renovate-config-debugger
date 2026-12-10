import { describe, expect, it } from "vitest";
import { gitlabFileUrl, gitlabProjectUrl, gitlabTreeUrl } from "./url";

describe("gitlab URL builders", () => {
  it("encodes the project id as one component and the ref as a query", () => {
    expect(gitlabFileUrl("https://gitlab.com/api/v4/", "o/r", "a%2Fb.json", "main")).toBe(
      "https://gitlab.com/api/v4/projects/o%2Fr/repository/files/a%2Fb.json/raw?ref=main",
    );
    expect(gitlabProjectUrl("https://gitlab.com/api/v4/", "o/r")).toBe(
      "https://gitlab.com/api/v4/projects/o%2Fr",
    );
  });

  it("builds the keyset tree URL", () => {
    expect(gitlabTreeUrl("https://gitlab.com/api/v4/", "o/r", "feat/x", 100)).toBe(
      "https://gitlab.com/api/v4/projects/o%2Fr/repository/tree?recursive=true&pagination=keyset&per_page=100&ref=feat%2Fx",
    );
  });
});
