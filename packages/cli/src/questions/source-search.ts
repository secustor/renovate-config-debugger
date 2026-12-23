import { runInNewContext } from "node:vm";
import { errorMessage } from "@renovate-config-debugger/engine/errors";
import { CliError } from "../io";

/** "What does Renovate's own code do here?": a line search over the files of the package. */
export interface SourceQuestion {
  pattern: string;
  /** A glob, or without wildcards a part of the path. Omitted: every file. */
  path?: string | undefined;
  ignoreCase?: boolean | undefined;
  /** Lines to add before and after each match. */
  context?: number | undefined;
  limit?: number | undefined;
}

export interface SourceMatch {
  /** Names the version too: `renovate@45.44.5/dist/…`. */
  file: string;
  line: number;
  text: string;
}

export interface SourceAnswer {
  renovateVersion: string;
  filesSearched: number;
  /** Every matching line, also those that `matches` leaves out. */
  matchingLines: number;
  matches: SourceMatch[];
  note: string;
}

export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;
export const MAX_CONTEXT = 40;
const TIME_LIMIT_MS = 2_000;
const MAX_LINE_LENGTH = 400;

/** Renovate's repository has `lib/x.ts` where the package has `dist/x.js`. */
function pathFilter(path: string): RegExp {
  const published = path
    .replace(/^\/+/, "")
    .replace(/^lib\//, "dist/")
    .replace(/\.ts$/, ".js");
  const source = published
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) => {
      switch (part) {
        case "**/":
          return "(?:.*/)?";
        case "**":
          return ".*";
        case "*":
          return "[^/]*";
        case "?":
          return "[^/]";
        default:
          return part.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);
      }
    })
    .join("");
  return new RegExp(/[*?]/.test(published) ? `^(?:dist/)?${source}$` : source);
}

/** Runs `search` under a time limit, which also stops a regex that backtracks forever. */
function limited<T>(search: () => T): T {
  try {
    return runInNewContext("search()", { search }, { timeout: TIME_LIMIT_MS }) as T;
  } catch (err) {
    // Made in the other context, so it is no `instanceof Error` here.
    const code = typeof err === "object" && err !== null && "code" in err ? err.code : undefined;
    if (code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      throw new CliError(
        `the search took longer than ${TIME_LIMIT_MS / 1000} seconds: use a simpler \`pattern\` ` +
          "(no nested repetition) or a narrower `path`",
      );
    }
    throw err;
  }
}

function compiled(pattern: string, ignoreCase: boolean): RegExp {
  try {
    return new RegExp(pattern, ignoreCase ? "i" : "");
  } catch (err) {
    throw new CliError(`\`pattern\` is not a valid regular expression: ${errorMessage(err)}`);
  }
}

const cut = (line: string): string =>
  line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}…` : line;

export function searchSource(
  files: ReadonlyMap<string, string>,
  renovateVersion: string,
  question: SourceQuestion,
): SourceAnswer {
  const { pattern, path, ignoreCase = false, context = 0, limit = DEFAULT_LIMIT } = question;
  const line = compiled(pattern, ignoreCase);
  const filter = path === undefined ? undefined : pathFilter(path);
  const matches: SourceMatch[] = [];
  let filesSearched = 0;
  let matchingLines = 0;
  limited(() => {
    for (const [file, text] of files) {
      if (filter && !filter.test(file)) {
        continue;
      }
      filesSearched += 1;
      const lines = text.split("\n");
      let shownTo = -1;
      for (const [index, content] of lines.entries()) {
        if (!line.test(content)) {
          continue;
        }
        matchingLines += 1;
        // A match inside the lines already shown needs no entry of its own.
        if (index > shownTo && matches.length < limit) {
          const first = Math.max(0, index - context, shownTo + 1);
          shownTo = index + context;
          matches.push({
            file: `renovate@${renovateVersion}/${file}`,
            line: first + 1,
            text: lines
              .slice(first, shownTo + 1)
              .map(cut)
              .join("\n"),
          });
        }
      }
    }
  });
  const empty = filesSearched === 0 ? " No file matches `path`." : "";
  return {
    renovateVersion,
    filesSearched,
    matchingLines,
    matches,
    note:
      `Compiled code of Renovate ${renovateVersion}; \`line\` is where each text starts. The ` +
      `user's version may differ: cite version and file.${empty}`,
  };
}
