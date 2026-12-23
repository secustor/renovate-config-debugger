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
