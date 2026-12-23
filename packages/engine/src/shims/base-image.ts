/**
 * Browser shim for `@renovatebot/base-image`, which renovate's util/exec graph
 * imports (renovate ≥ 44.19x). Upstream re-exports `@containerbase/base`, whose
 * module scope reads `../package.json` through `createRequire` — undefined in
 * the browser, and a "Cannot find module" crash in the CLI's inlined bundle,
 * where `import.meta.url` is the chunk. Four names reach the config pipeline:
 * `toolNames` (validation's `constraints` key check), `tools` and
 * `isContainerbase` (exec-only paths that never run here), and
 * `replaceUrlPrefix` (the datasources' `urlReplacements`, renovate ≥ 45.44). The tool table stays
 * upstream's own data — the package's exported `tools.json`, resolved by the
 * plugin — so validation's verdicts don't drift from Renovate's.
 */
import { tools } from "@containerbase/base/tools.json";

export { tools };

export const toolNames: string[] = Object.keys(tools);

export function isContainerbase(): boolean {
  return false;
}

interface UrlPrefixRule {
  from: string;
  to: string;
}

/** Same semantics as upstream: rules apply in order, each to the previous result. */
export function replaceUrlPrefix(
  url: string,
  rules: UrlPrefixRule[],
): { url: string; applied: UrlPrefixRule[] } {
  let result = url;
  const applied: UrlPrefixRule[] = [];
  for (const rule of rules) {
    if (result.startsWith(rule.from)) {
      result = rule.to + result.slice(rule.from.length);
      applied.push(rule);
    }
  }
  return { url: result, applied };
}
