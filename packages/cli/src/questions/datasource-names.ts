import { validatedConfigOf } from "@renovate-config-debugger/app/headless";
import {
  listDatasourceNames,
  type PipelineInput,
  renovateVersion,
  type TraceResult,
} from "@renovate-config-debugger/engine";
import { isPlainObject, isString } from "@renovate-config-debugger/engine/is";

/**
 * "Does this datasource exist?" — Renovate's validator checks only that a name is present, and
 * the lookup then skips the dependency (workers/repository/process/lookup/index.js).
 */

/** What Renovate does with an unknown name, per option that takes one. */
const EFFECTS: Readonly<Record<string, string>> = {
  datasourceTemplate: "Renovate skips the dependencies this manager extracts",
  overrideDatasource: "Renovate skips the dependencies this rule matches",
  matchDatasources: "the entry matches nothing",
};

/** One row per character of `a`: the classic edit distance, on two short names. */
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (const [i, charA] of a.split("").entries()) {
    const next = [i + 1];
    for (const [j, charB] of b.split("").entries()) {
      next.push(
        Math.min(
          (next[j] ?? 0) + 1,
          (row[j + 1] ?? 0) + 1,
          (row[j] ?? 0) + (charA === charB ? 0 : 1),
        ),
      );
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

/** The nearest real names, or none when nothing is near enough to be a typo. */
export function closestDatasources(name: string): string[] {
  const limit = Math.max(1, Math.floor(name.length / 3));
  const ranked = listDatasourceNames()
    .map((candidate) => ({ candidate, distance: editDistance(name.toLowerCase(), candidate) }))
    .filter(({ distance }) => distance <= limit);
  const best = Math.min(...ranked.map(({ distance }) => distance));
  return ranked.filter(({ distance }) => distance === best).map(({ candidate }) => candidate);
}

/** Templates, globs, regexes and negations are not names; `custom.*` is the user's own. */
function isUnknown(value: string, ignoreCase: boolean): boolean {
  if (!/^[\w.-]+$/.test(value) || value.startsWith("custom.")) {
    return false;
  }
  return !listDatasourceNames().includes(ignoreCase ? value.toLowerCase() : value);
}

function sentence(name: string, where: string, effect: string): string {
  const closest = closestDatasources(name);
  const hint = closest.length > 0 ? ` Closest: ${closest.join(", ")}.` : "";
  return `warning: "${name}" (${where}) is not a datasource in Renovate ${renovateVersion}, so ${effect}.${hint}`;
}

function notesIn(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(notesIn);
  }
  if (!isPlainObject(value)) {
    return [];
  }
  return Object.entries(value).flatMap(([key, child]) => {
    const effect = Object.hasOwn(EFFECTS, key) ? EFFECTS[key] : undefined;
    if (effect === undefined) {
      return notesIn(child);
    }
    // Only the matcher ignores case (util/string-match.js).
    return [child]
      .flat()
      .filter(isString)
      .filter((name) => isUnknown(name, key === "matchDatasources"))
      .map((name) => sentence(name, key, effect));
  });
}

/** Only the layers the user wrote: a preset's mistake is not theirs to fix. */
export function datasourceNameNotes(
  result: TraceResult,
  input: Pick<PipelineInput, "globalConfig" | "inheritedConfig">,
): string[] {
  const layers = [input.globalConfig, input.inheritedConfig, validatedConfigOf(result)];
  return [...new Set(notesIn(layers))];
}

export function dependencyDatasourceNotes(datasource: string | undefined): string[] {
  return datasource !== undefined && isUnknown(datasource, false)
    ? [sentence(datasource, "your `dep`", "Renovate would skip this dependency")]
    : [];
}
