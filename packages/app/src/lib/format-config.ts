import { jsonFile } from "@renovate-config-debugger/engine/json";

/**
 * `text` re-indented with two spaces, or why it cannot be. Strict JSON only: a
 * document using JSON5 syntax says so rather than being silently rewritten into
 * JSON with its comments discarded.
 */
export function formatConfigText(
  text: string,
  allowsJson5: boolean,
): { formatted: string } | { problem: string } {
  try {
    return { formatted: jsonFile(JSON.parse(text)) };
  } catch {
    return {
      problem: allowsJson5
        ? "Can't format: this reformats strict JSON, and this document is either invalid or uses JSON5 syntax (comments, unquoted keys, trailing commas) that reformatting would discard."
        : "Can't format: fix the JSON syntax first — the editor's markers show where.",
    };
  }
}
