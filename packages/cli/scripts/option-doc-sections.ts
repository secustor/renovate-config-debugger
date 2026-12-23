/** Splits Renovate's option pages (`docs/usage/*.md`) into one Markdown text per option. */

const DOCS_SITE = "https://docs.renovatebot.com/";

/** Placeholders Renovate's docs build fills in; the lists are not in the tag's Markdown. */
const GENERATED_LIST = /<!-- [\w-]+-(?:begin|start) -->/g;
const COMMENT = /<!--.*?-->\n?/gs;

/**
 * `./page.md#part` → the page on the docs site, so a link works outside the repository. A link
 * within the page keeps its text only: that is another option's name.
 */
function absoluteLinks(markdown: string): string {
  return markdown
    .replaceAll(/\[([^\]]+)\]\(#[^)\s]*\)/g, "$1")
    .replaceAll(
      /\]\((?:\.\/)?([\w./-]+)\.(md|json)(#[^)\s]*)?\)/g,
      (_link, page: string, extension: string, anchor = "") => {
        const path = page.replace(/(?:^|\/)index$/, "");
        const file = extension === "json" ? `${page}.json` : `${path}/`;
        return `](${DOCS_SITE}${file}${String(anchor)})`;
      },
    );
}

/** Repeats, because removing one comment can join the halves of another. */
function withoutComments(markdown: string): string {
  let text = markdown;
  let previous: string;
  do {
    previous = text;
    text = previous.replaceAll(COMMENT, "");
  } while (text !== previous);
  return text;
}

function clean(lines: readonly string[]): string {
  const text = withoutComments(
    lines.join("\n").replaceAll(GENERATED_LIST, "(list left out here, see the docs page)"),
  )
    .replaceAll(/\n{3,}/g, "\n\n")
    .replace(/\n+---\s*$/, "");
  return absoluteLinks(text).trim();
}

/**
 * Keyed as the heading spells it: `automerge`, or `packageRules.matchDepNames` for a nested
 * option. Every other `###` heading (an example, a value) stays in its option's text.
 */
export function splitOptionDocs(markdown: string): Map<string, string> {
  const sections = new Map<string, string[]>();
  let parent: string | undefined;
  let current: string[] | undefined;
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
    }
    const heading = fenced ? null : /^(##|###) (?:`([^`]+)`)?/.exec(line);
    const [, level, name] = heading ?? [];
    if (level === "##") {
      parent = name;
      current = name === undefined ? undefined : [];
    } else if (name !== undefined && parent !== undefined && name.startsWith(`${parent}.`)) {
      current = [];
    } else {
      current?.push(line);
      continue;
    }
    if (name !== undefined && current) {
      sections.set(name, current);
    }
  }
  const texts = [...sections].map(([name, lines]) => [name, clean(lines)] as const);
  return new Map(texts.filter(([, text]) => text !== ""));
}
