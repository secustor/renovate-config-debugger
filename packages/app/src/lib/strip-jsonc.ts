import { isSpaceAt, skipComment, skipString } from "@renovate-config-debugger/engine/text-scan";

/** `text` without comments and trailing commas, so a JSONC-style document can
 *  go through `JSON.parse`. String contents are never touched. */
export function stripJsonc(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === '"') {
      const end = skipString(text, i);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    const afterComment = skipComment(text, i);
    if (afterComment !== null) {
      out += " ";
      i = afterComment;
      continue;
    }
    if (text[i] === "," && closesNext(text, i + 1)) {
      i += 1;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/** Whether the next significant character closes an object or array. */
function closesNext(text: string, start: number): boolean {
  let i = start;
  while (i < text.length) {
    const afterComment = skipComment(text, i);
    if (afterComment !== null) {
      i = afterComment;
    } else if (isSpaceAt(text, i)) {
      i += 1;
    } else {
      return text[i] === "}" || text[i] === "]";
    }
  }
  return false;
}
