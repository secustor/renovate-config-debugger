import { isPlainObject, isString } from "./is";

/**
 * Renovate compiles patterns with RE2; the browser graph has only JavaScript's
 * RegExp, which accepts more. What only RegExp accepts would look fine here and
 * be refused by Renovate, so it is found by reading the pattern.
 */

export interface Re2Incompatibility {
  /** Where in the config the pattern is, e.g. `customManagers[0].matchStrings[1]`. */
  path: string;
  pattern: string;
  /** What RE2 rejects, e.g. "lookahead (?=". */
  syntax: string[];
}

const GROUPS: readonly (readonly [string, string])[] = [
  ["(?=", "lookahead (?="],
  ["(?!", "negative lookahead (?!"],
  ["(?<=", "lookbehind (?<="],
  ["(?<!", "negative lookbehind (?<!"],
];

/** The syntax in one pattern (a RegExp source) that RE2 does not have. */
export function re2UnsupportedSyntax(pattern: string): string[] {
  const found = new Set<string>();
  let inClass = false;
  for (let at = 0; at < pattern.length; at += 1) {
    const char = pattern[at];
    if (char === "\\") {
      const reference = /^\\(?:[1-9]|k<[^>]*>)/.exec(pattern.slice(at, at + 80));
      if (reference && !inClass) {
        found.add(`backreference ${reference[0]}`);
      }
      at += 1;
    } else if (inClass) {
      inClass = char !== "]";
    } else if (char === "[") {
      inClass = true;
    } else if (char === "(") {
      const group = GROUPS.find(([open]) => pattern.startsWith(open, at));
      if (group) {
        found.add(group[1]);
      }
    }
  }
  return [...found];
}

/** The RegExp source of a config value, or null when the value is not a regex. */
function regexSourceOf(key: string, value: string, owner: Record<string, unknown>): string | null {
  if (key === "extractVersion" || (key === "matchStrings" && owner.customType !== "jsonata")) {
    return value;
  }
  if (key.startsWith("versioning") && value.startsWith("regex:")) {
    return value.slice("regex:".length);
  }
  return /^!?\/.*\/i?$/s.exec(value) ? value.replace(/^!?\//, "").replace(/\/i?$/, "") : null;
}

/** Every pattern anywhere in `config` that RE2 would reject. */
export function findRe2Incompatibilities(config: Record<string, unknown>): Re2Incompatibility[] {
  const found: Re2Incompatibility[] = [];
  const check = (path: string, key: string, value: unknown, owner: Record<string, unknown>) => {
    if (isString(value)) {
      const source = regexSourceOf(key, value, owner);
      const syntax = source === null ? [] : re2UnsupportedSyntax(source);
      if (syntax.length > 0) {
        found.push({ path, pattern: value, syntax });
      }
    } else if (Array.isArray(value)) {
      for (const [index, entry] of value.entries()) {
        check(`${path}[${index}]`, key, entry, owner);
      }
    } else if (isPlainObject(value)) {
      walk(value, `${path}.`);
    }
  };
  const walk = (node: Record<string, unknown>, prefix: string) => {
    for (const [key, value] of Object.entries(node)) {
      check(`${prefix}${key}`, key, value, node);
    }
  };
  walk(config, "");
  return found;
}
