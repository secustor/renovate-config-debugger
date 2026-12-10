import { describe, expect, it } from "vitest";
import { TREE_LISTING_PLATFORMS } from "../../contracts";
import { getRepoPlatform, listingPlatformIds } from ".";
import { forgejo } from "./forgejo";
import { gitea } from "./gitea";
import { github } from "./github";
import { gitlab } from "./gitlab";

describe("repo platform registry", () => {
  it("dispatches each platform id to its own module", () => {
    expect(getRepoPlatform("github")).toBe(github);
    expect(getRepoPlatform("gitlab")).toBe(gitlab);
    expect(getRepoPlatform("gitea")).toBe(gitea);
    expect(getRepoPlatform("forgejo")).toBe(forgejo);
    for (const id of ["github", "gitlab", "gitea", "forgejo"]) {
      expect(getRepoPlatform(id).id).toBe(id);
    }
  });

  it("refuses an unknown id, prototype keys included", () => {
    expect(() => getRepoPlatform("bitbucket")).toThrow(/bitbucket/);
    expect(() => getRepoPlatform("constructor")).toThrow(/constructor/);
  });

  it("lists exactly the platforms the app's tree-listing contract names", () => {
    expect(listingPlatformIds().toSorted()).toEqual([...TREE_LISTING_PLATFORMS].toSorted());
  });
});
