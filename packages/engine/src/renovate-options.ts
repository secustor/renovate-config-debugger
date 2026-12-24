/**
 * Renovate's option table, apart from `renovate-adapter.ts` so the editor's
 * schema chunk can import it without the rest of Renovate: it depends on
 * generated lists only.
 */
export { getOptions } from "renovate/dist/config/options/index.js";
// `parents` alone is partial since upstream added `scopes`; this is the set its validator enforces.
export { getAllowedParents } from "renovate/dist/config/options/scopes.js";
