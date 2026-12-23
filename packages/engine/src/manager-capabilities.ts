/**
 * Which managers implement which optional function, as small tables: importing
 * `modules/manager/index.js` would pull every manager into the bundle.
 * `test/manager-capabilities.node.test.ts` checks them against Renovate.
 */

/** Managers that write the new value themselves; all others use auto-replace. */
export const UPDATE_DEPENDENCY_MANAGERS: readonly string[] = [
  "ant",
  "bun",
  "copier",
  "deno",
  "git-submodules",
  "gomod",
  "gradle",
  "hermit",
  "homebrew",
  "maven",
  "npm",
];

/** Managers that can write `bumpVersion` (`bumpPackageVersion`). Renovate's own
 *  `supportedManagers` names only five of them. */
export const BUMP_VERSION_MANAGERS: readonly string[] = [
  "cargo",
  "helmv3",
  "julia",
  "maven",
  "npm",
  "nuget",
  "ocb",
  "pep621",
  "poetry",
  "sbt",
];

/** Managers where `rangeStrategy: auto` means `update-lockfile`, unless the
 *  manager has its own `getRangeStrategy`. */
export const UPDATE_LOCKED_DEPENDENCY_MANAGERS: readonly string[] = [
  "bundler",
  "cargo",
  "composer",
  "gemspec",
  "mise",
  "npm",
  "paket",
  "pep621",
  "poetry",
  "terraform",
];
