import { errorMessage } from "./errors";
import type { CustomManagerInput } from "./extract";
import { isNonEmptyString, isPlainObject, isString } from "./is";
import { regEx, regexMatchAll } from "./renovate-adapter";
import type { TraceEvent } from "./trace/model";

/**
 * Why a custom manager extracted what it did, per matchString. The regex
 * counts are computed; the rest is what upstream's extractor logs while it
 * runs, so it exists only in the shimmed graph.
 */

export interface MatchStringReport {
  index: number;
  /** How often the pattern matched; for `recursive`, inside the previous
   *  pattern's matches. Not reported for JSONata. */
  matches?: number;
  problem?: string;
}

export interface CustomExtractionReport {
  matchStrings: MatchStringReport[];
  /** What went wrong outside a single matchString, or with the matches found. */
  problems: string[];
}

/** An extractor's failure in words: upstream's regex errors keep the reason
 *  beside a constant message, and JSONata throws plain objects. */
export function extractErrorText(err: unknown): string {
  const { validationMessage, message } = (err ?? {}) as Record<string, unknown>;
  if (isString(validationMessage)) {
    return validationMessage;
  }
  return isString(message) ? message : errorMessage(err);
}

function regexReports(
  patterns: readonly string[],
  strategy: unknown,
  content: string,
): MatchStringReport[] {
  let spans = [content];
  return patterns.map((pattern, index) => {
    let regex: RegExp;
    try {
      regex = regEx(pattern, "g");
    } catch (err) {
      return { index, problem: extractErrorText(err) };
    }
    const found = spans.flatMap((span) => regexMatchAll(regex, span)).map(([match]) => match);
    if (strategy === "recursive") {
      spans = found;
    }
    const where =
      strategy === "recursive" && index > 0
        ? `inside the matches of matchStrings[${index - 1}]`
        : "in the file";
    return {
      index,
      matches: found.length,
      ...(found.length === 0 ? { problem: `matches nothing ${where}` } : {}),
    };
  });
}

const QUERY_PROBLEMS: readonly (readonly [string, string])[] = [
  ["Error executing jsonata query", "failed"],
  ["The jsonata query returned no matches", "returned nothing"],
  ["Query results failed schema validation", "returned something other than dependency objects"],
];

function queryReports(queries: readonly string[], logs: readonly LogRecord[]): MatchStringReport[] {
  return queries.map((query, index) => {
    for (const { title, meta } of logs) {
      const known = QUERY_PROBLEMS.find(([start]) => title.startsWith(start));
      if (known && meta.jsonataQuery === query) {
        const cause = isPlainObject(meta.err) ? `: ${extractErrorText(meta.err)}` : "";
        return { index, problem: `${known[1]}${cause}` };
      }
    }
    return { index };
  });
}

interface LogRecord {
  title: string;
  meta: Record<string, unknown>;
}

/** What upstream's `isValidDependency` found missing in a match. */
function missingFields(dep: Record<string, unknown>): string {
  const has = (field: string) => {
    const value = dep[field];
    return isNonEmptyString(value) && value.trim() !== "";
  };
  return [
    has("depName") || has("packageName") ? "" : "depName or packageName",
    has("currentValue") || has("currentDigest") ? "" : "currentValue or currentDigest",
    has("datasource") ? "" : "datasource",
  ]
    .filter(isNonEmptyString)
    .join(", ");
}

function matchProblems(block: CustomManagerInput, logs: readonly LogRecord[]): string[] {
  const discarded = new Map<string, number>();
  const problems = new Set<string>();
  for (const { title, meta } of logs) {
    if (
      title.startsWith("Discovered a package dependency") &&
      isPlainObject(meta.packageDependency)
    ) {
      const missing = missingFields(meta.packageDependency);
      discarded.set(missing, (discarded.get(missing) ?? 0) + 1);
    } else if (title.startsWith("Error compiling template")) {
      problems.add(`this template does not compile: ${String(meta.template)}`);
    } else if (title.startsWith("Error while parsing file")) {
      problems.add(
        `the file cannot be parsed as ${String(block.fileFormat)}: ${extractErrorText(meta.err)}`,
      );
    } else if (/^Invalid (?:regex|JSONata) manager registryUrl/.test(title)) {
      problems.add(
        `registryUrl is not a URL, so it was left out: ${String(meta.value ?? meta.url)}`,
      );
    }
  }
  for (const [missing, count] of discarded) {
    problems.add(`${count} of the matches discarded, because they set no ${missing}`);
  }
  return [...problems];
}

export function explainCustomExtraction(
  block: CustomManagerInput,
  content: string,
  events: readonly TraceEvent[],
): CustomExtractionReport {
  const logs = events.map(({ title, meta }) => ({ title, meta: isPlainObject(meta) ? meta : {} }));
  const strings = Array.isArray(block.matchStrings) ? block.matchStrings.filter(isString) : [];
  return {
    matchStrings:
      block.customType === "jsonata"
        ? queryReports(strings, logs)
        : regexReports(strings, block.matchStringsStrategy, content),
    problems: matchProblems(block, logs),
  };
}
