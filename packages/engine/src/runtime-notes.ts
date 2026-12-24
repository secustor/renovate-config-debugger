/**
 * Hand-written runtime facts about options that the one-line upstream metadata lacks.
 * Each entry cites the pinned `renovate/dist` source; the lists in them are generated.
 */

import { releaseConstraints } from "../data/datasources.generated.json";
import { bumpPackageVersion, unlistedRegistryAliases } from "../data/managers.generated.json";

export const RUNTIME_NOTES: Readonly<Record<string, string>> = {
  // workers/repository/updates/generate.js (pending filter, highest value), update/branch/index.js
  minimumGroupSize:
    "Counts the updates in the branch. Pending ones (e.g. under minimumReleaseAge) are removed " +
    "first, unless all are pending. Use it to make a group wait. Checked only when the branch " +
    "does not exist yet.",
  // modules/manager/*/index.js (`bumpPackageVersion`)
  bumpVersion:
    `Implemented for ${bumpPackageVersion.join(", ")}; supportedManagers is incomplete. ` +
    "Otherwise use bumpVersions.",
  // workers/repository/update/branch/index.js
  bumpVersions:
    "Runs last, after package files, lock files and postUpgradeTasks. A version copied into a " +
    "lock file needs its own entry.",
  // modules/manager/maven/extract.js, modules/manager/*
  registryAliases:
    "For maven only image references; see urlReplacements. Also read by " +
    `${unlistedRegistryAliases.join(", ")}, which the metadata omits.`,
  // util/url-replacements.js, util/http/url-replacements.js, util/http/http.js
  urlReplacements:
    "Sends registry requests to a mirror or proxy. Maven datasource GET/HEAD requests only; " +
    "experimental, self-hosted (global) config only, Renovate 45.43.0 or later. Both prefixes " +
    "are URLs ending in `/`; https to http is ignored. Skipped when a hostRule has credentials " +
    "for either host, or the original host is disabled or has a custom CA.",
  // workers/repository/update/pr/changelog/{release-notes,source}.js, update/pr/body/index.js
  sourceDirectory:
    "Used to find the changelog file and to build source links, not to match release tags.",
  // modules/datasource/common.js, workers/repository/update/pr/changelog/release-notes.js
  extractVersion:
    "Also applied to release tags when finding release notes. It filters registry versions too, " +
    "so make a tag prefix optional.",
  // modules/datasource/common.js, modules/datasource/*
  constraintsFiltering:
    "`strict` filters only releases whose datasource returns constraints: " +
    `${releaseConstraints.join(", ")} (go through a GOPROXY). For others, such as nuget, ` +
    "maven and docker, it does nothing; use allowedVersions.",
};
