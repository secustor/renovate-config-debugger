import type { TREE_LISTING_PLATFORMS } from "../../contracts";
import { ownValue } from "../../is";
import type { HostPlatform } from "../presets/host-transport";
import { forgejo } from "./forgejo";
import { gitea } from "./gitea";
import { github } from "./github";
import { gitlab } from "./gitlab";
import type { ListingRepoPlatform, RepoPlatformModule } from "./types";

type TreeListingPlatform = (typeof TREE_LISTING_PLATFORMS)[number];

/** Every platform's module; one the app gates as listable must implement `listFiles`. */
const platforms: {
  [P in HostPlatform]: P extends TreeListingPlatform ? ListingRepoPlatform : RepoPlatformModule;
} = { github, gitlab, gitea, forgejo };

export function getRepoPlatform(id: string): RepoPlatformModule {
  const module = ownValue(platforms, id);
  if (module === undefined) {
    throw new Error(`no repository access is implemented for platform "${id}"`);
  }
  return module;
}

/** The ids whose module lists files — checked against the app's gate in a test. */
export function listingPlatformIds(): HostPlatform[] {
  return Object.values(platforms)
    .filter((module) => module.listFiles !== undefined)
    .map((module) => module.id);
}
