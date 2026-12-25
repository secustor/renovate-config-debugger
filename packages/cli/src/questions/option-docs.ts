import {
  getOptionIndex,
  listManagerNames,
  type OptionDoc,
  type OptionPlacement,
  renovateVersion,
} from "@renovate-config-debugger/engine";
import { CliError } from "../io";
import { loadOptionDocs } from "../generated-data";
import type { RunTransport } from "../run-input";

/**
 * "What does this option mean, in the Renovate we pin?" — behind `rcd docs`
 * and the MCP server's `get_option_docs` (see `./pipeline` for what this layer
 * is). No held run is involved: the answer depends only on the pinned
 * Renovate's own option table and documentation.
 */

export interface OptionDocsQuestion {
  /** An option name, or a substring when `search` is set. */
  name: string;
  search?: boolean | undefined;
  /** Return the documentation text uncut. */
  full?: boolean | undefined;
  transport: RunTransport;
}

/** Enough of an option to pick the one you meant; ask again by name for the rest. */
export interface OptionMatch {
  name: string;
  type: string;
  description: string;
  matchedIn: "name" | "description" | "documentation";
  /** The matching line, when only the documentation matched. */
  excerpt?: string;
}

/** Renovate's option table entry plus the official documentation text. */
export interface DocumentedOption extends OptionDoc {
  documentation?: string;
  /** Why `documentation` is absent, or that it was cut. */
  documentationNote?: string;
}

export type OptionDocsAnswer =
  | { kind: "search"; matches: OptionMatch[]; total: number; notes: string[] }
  | { kind: "option"; doc: DocumentedOption };

/** Longer than most sections, short enough to read next to the metadata. */
const DOCUMENTATION_LIMIT = 4_000;
/** Text matches are the weaker ones, and a common word is in most sections. */
const TEXT_MATCH_LIMIT = 20;
const EXCERPT_LIMIT = 200;

const NO_SUCH_OPTION: Record<RunTransport, (name: string) => string> = {
  cli: (name) =>
    `Renovate ${renovateVersion} has no option "${name}" — try \`rcd docs ${name} --search\``,
  mcp: (name) => `Renovate ${renovateVersion} has no option "${name}" — retry with search: true`,
};

const FULL_HINT: Record<RunTransport, string> = { cli: "`--full`", mcp: "`full: true`" };

/** One text per option: `hostRules.matchHost` documents `matchHost`. */
function documentationOf(
  sections: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  const exact = sections[name];
  if (exact !== undefined) {
    return exact;
  }
  const nested = Object.entries(sections).filter(([heading]) => heading.endsWith(`.${name}`));
  return nested.length > 1
    ? nested.map(([heading, text]) => `### ${heading}\n\n${text}`).join("\n\n")
    : nested[0]?.[1];
}

/** Cut at a paragraph, and never inside a code block. */
function shorten(text: string): string {
  const paragraphs = text.split("\n\n");
  let kept = "";
  let candidate = "";
  for (const paragraph of paragraphs) {
    candidate = candidate === "" ? paragraph : `${candidate}\n\n${paragraph}`;
    if (candidate.length > DOCUMENTATION_LIMIT) {
      break;
    }
    if ((candidate.match(/^\s*```/gm)?.length ?? 0) % 2 === 0) {
      kept = candidate;
    }
  }
  return kept === "" ? text.slice(0, DOCUMENTATION_LIMIT) : kept;
}

function documentationFields(
  text: string | undefined,
  full: boolean,
  transport: RunTransport,
): Pick<DocumentedOption, "documentation" | "documentationNote"> {
  if (text === undefined) {
    return {
      documentationNote: "Renovate's documentation has no text on this option beyond this entry.",
    };
  }
  if (full || text.length <= DOCUMENTATION_LIMIT) {
    return { documentation: text };
  }
  const documentation = shorten(text);
  return {
    documentation,
    documentationNote:
      `Cut to the first ${documentation.length} of ${text.length} characters; ` +
      `${FULL_HINT[transport]} returns all of it.`,
  };
}

const EVERY_MANAGER = "(every manager block)";

/** Over a hundred manager names say no more than "every manager". */
export function collapseManagers(placement: OptionPlacement): OptionPlacement {
  if (placement.kind === "unrestricted") {
    return placement;
  }
  const managers = new Set(listManagerNames());
  const others = placement.parents.filter((parent) => !managers.has(parent));
  return placement.parents.length - others.length === managers.size
    ? { ...placement, parents: [...others, EVERY_MANAGER] }
    : placement;
}

function excerptOf(text: string, needle: string): string | undefined {
  const line = text.split("\n").find((candidate) => candidate.toLowerCase().includes(needle));
  return line?.trim().slice(0, EXCERPT_LIMIT);
}

function searchOptions(
  query: string,
  options: readonly OptionDoc[],
  sections: Readonly<Record<string, string>>,
): { matches: OptionMatch[]; omitted: number } {
  const needle = query.toLowerCase();
  const byName: OptionMatch[] = [];
  const byDescription: OptionMatch[] = [];
  const byDocumentation: OptionMatch[] = [];
  for (const { name, type, description } of options) {
    if (name.toLowerCase().includes(needle)) {
      byName.push({ name, type, description, matchedIn: "name" });
    } else if (description.toLowerCase().includes(needle)) {
      byDescription.push({ name, type, description, matchedIn: "description" });
    } else {
      const excerpt = excerptOf(documentationOf(sections, name) ?? "", needle);
      if (excerpt !== undefined) {
        byDocumentation.push({ name, type, description, matchedIn: "documentation", excerpt });
      }
    }
  }
  const byText = [...byDescription, ...byDocumentation];
  const shown = byText.slice(0, TEXT_MATCH_LIMIT);
  return { matches: [...byName, ...shown], omitted: byText.length - shown.length };
}

export async function askOptionDocs(question: OptionDocsQuestion): Promise<OptionDocsAnswer> {
  const { name, search, full = false, transport } = question;
  const index = getOptionIndex();
  const docs = await loadOptionDocs();
  if (search) {
    const { matches, omitted } = searchOptions(
      name,
      [...index.options.values()],
      docs.ok ? docs.data.sections : {},
    );
    return {
      kind: "search",
      matches,
      total: index.options.size,
      notes: [
        ...(docs.ok ? [] : [docs.problem]),
        ...(omitted > 0
          ? [`${omitted} more options mention it only in their text — use a longer search text.`]
          : []),
      ],
    };
  }
  const doc = index.options.get(name);
  if (!doc) {
    throw new CliError(NO_SUCH_OPTION[transport](name));
  }
  // The text goes first: it answers more questions than the metadata after it.
  const { name: option, description, ...metadata } = doc;
  return {
    kind: "option",
    doc: {
      name: option,
      description,
      ...(docs.ok
        ? documentationFields(documentationOf(docs.data.sections, name), full, transport)
        : { documentationNote: docs.problem }),
      ...metadata,
    },
  };
}
