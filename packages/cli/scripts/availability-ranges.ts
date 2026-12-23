import type { NameKind, Names } from "./renovate-names.ts";

/** Ranges as `inRange` in `src/version-range.ts` reads them. */
export type AvailabilityRanges = Record<NameKind, Record<string, string>>;

export const KINDS: readonly NameKind[] = [
  "options",
  "values",
  "presets",
  "managers",
  "datasources",
  "versionings",
];

/** The values of an option that is itself new or gone say nothing the option does not. */
function changedNames(kind: NameKind, from: Names, to: Names): string[] {
  const changed = [...to[kind].difference(from[kind])];
  return kind === "values"
    ? changed.filter((value) => from.options.has(value.slice(0, value.indexOf("="))))
    : changed;
}

/** Records what `version` added and removed. A name that never changes gets no entry. */
export function recordVersion(
  ranges: AvailabilityRanges,
  before: Names,
  after: Names,
  version: string,
): void {
  for (const kind of KINDS) {
    const table = ranges[kind];
    for (const name of changedNames(kind, before, after)) {
      const earlier = table[name];
      table[name] = `${earlier === undefined ? "" : `${earlier} || `}>=${version}`;
    }
    for (const name of changedNames(kind, after, before)) {
      const earlier = table[name];
      table[name] = `${earlier === undefined ? "" : `${earlier} `}<${version}`;
    }
  }
}
