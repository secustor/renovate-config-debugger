import { isNullOrUndefined } from "./is";
import { jsonText } from "./json";
import { getAllowedParents, getOptions } from "./renovate-adapter";
import { RUNTIME_NOTES } from "./runtime-notes";
import { renovateVersion } from "./version";

/**
 * Roadmap 072 — the option projection.
 *
 * Every field here is Renovate's own metadata for the PINNED version, never a
 * restatement of it. The types below are declared locally on purpose: only
 * `renovate-adapter.ts` may reach into `renovate/dist`, and that boundary is
 * CI-enforced, so these mirror upstream's `config/types.d.ts` structurally
 * rather than importing it.
 */

/**
 * Renovate's config-stage ladder. Not documentation metadata: `filterConfig`
 * (upstream `config/index.js`) DELETES an option from the config once the
 * pipeline has passed the option's stage.
 */
export type OptionStage = "global" | "inherit" | "repository" | "package" | "branch" | "pr";

/** One conditional-requirement clause of an option's `requiredIf`. */
export interface OptionRequiredIf {
  siblingProperties: readonly { property: string; value: string }[];
}

/**
 * WHERE an option may appear — stated, never left to inference.
 *
 * Renovate's validator builds `optionParents` only from options that declare
 * `parents` or `scopes` (upstream `getAllowedParents`) other than the `any`
 * scope, and enforces nesting only for those keys, so declaring neither (or
 * `any`) is not missing data: it is upstream saying the option is legal at the
 * top level AND inside any container object. Making this field required is what stops a renderer
 * silently printing nothing and letting the reader guess.
 */
export type OptionPlacement =
  /**
   * Upstream declares `parents` or `scopes`: Renovate's validator rejects the
   * option anywhere else. `topLevel` is upstream's `"."` entry, lifted out — it is a
   * placement fact, not the name of a parent option.
   */
  | { readonly kind: "restricted"; readonly parents: readonly string[]; readonly topLevel: boolean }
  /** Upstream declares neither, or the `any` scope — see above; this is a
   *  statement about upstream's code, not an assumption. */
  | { readonly kind: "unrestricted" };

/** UI-friendly view of one entry of renovate's option metadata. */
export interface OptionDoc {
  name: string;
  description: string;
  type: string;
  subType?: string;
  default?: unknown;
  allowedValues?: string[];
  supportedManagers?: string[];
  supportedPlatforms?: string[];
  /** Only configurable on the self-hosted/global level */
  globalOnly?: boolean;
  experimental?: boolean;
  experimentalDescription?: string;
  /** Tracking issues for an `experimental` option, as URLs — computed here so
   *  no renderer has to know the shape of a renovatebot issue link. */
  experimentalIssueUrls?: readonly string[];
  deprecationMsg?: string;
  advancedUse?: boolean;
  /** Where this option may appear. Always present — see `OptionPlacement`. */
  placement: OptionPlacement;
  /**
   * Set when other options declare this one as their `parents` entry, i.e.
   * its children are themselves Renovate options rather than free-form keys.
   */
  isContainer?: true;
  /**
   * The options RESTRICTED to this container — the ones that named it in
   * `parents`.
   *
   * NOT "everything valid here": any option with an `unrestricted` placement
   * may also appear inside this container, and most options are unrestricted.
   * Renderers must say so alongside the list or they turn one ambiguity into
   * a worse one.
   */
  childOptions?: readonly string[];
  /** Entries are patterns: globs or `/…/` regexes, unless `patternRule` says otherwise. */
  patternMatch?: true;
  /** Set where Renovate does NOT follow the shared pattern rule. */
  patternRule?: string;
  /** Hand-written runtime fact, not upstream metadata — see `runtime-notes.ts`. */
  runtimeNotes?: string;
  /** An integer option that accepts negative values (`prPriority`). */
  allowNegative?: true;
  /** The value may contain Renovate template expressions. */
  supportsTemplating?: true;
  /** Renovate drops this option from the config once the pipeline passes this
   *  stage. */
  stage?: OptionStage;
  /** Declared in Renovate's option table; the PINNED validator never reads it
   *  — see `REQUIRED_IF_NOTE`. */
  requiredIf?: readonly OptionRequiredIf[];
  /** May be set in the inherited config layer. */
  inheritConfigSupport?: true;
  /** A bare string is massaged into a one-element array (`config/massage.js`). */
  allowString?: true;
  /** Children skip the generic recursive validation (upstream `freeChoice`);
   *  some options still have dedicated checks. */
  freeChoice?: true;
  /** Upstream's `format` constraint on a string (or string-array) option. */
  format?: "regex";
  /** Preset and repo values MERGE rather than replace. Only ever `true` — the
   *  three upstream `mergeable: false` entries are the default and say
   *  nothing. */
  mergeable?: true;
  /** Prose for the flags above, by reference to the static notes in this
   *  module — the flag is the machine-readable fact, this is the sentence. */
  notes?: readonly string[];
  /** Deep link into the renovate documentation */
  url: string;
}

export interface OptionIndex {
  /**
   * Container option name → the options RESTRICTED to it (see
   * `OptionDoc.childOptions`), derived from upstream's `getAllowedParents` —
   * packageRules, hostRules, major, npm, …. Keys of objects nested under
   * anything else (constraints, customEnvVariables, …) are free-form.
   *
   * A lower bound on truth: `minor` is here only because options like
   * `enabled` declare the `updateType` scope.
   */
  containers: ReadonlyMap<string, readonly string[]>;
  options: ReadonlyMap<string, OptionDoc>;
}

/** The page every pattern-matching explanation cites — shared with
 *  `error-translations.ts` so the two can't drift. */
export const STRING_PATTERN_MATCHING_DOCS_URL =
  "https://docs.renovatebot.com/string-pattern-matching/";

/** The page every templating explanation cites — shared with the CLI's pretty
 *  projection so the two can't drift. */
export const TEMPLATES_DOCS_URL = "https://docs.renovatebot.com/templates/";

/**
 * Every clause is traceable to the pinned Renovate: array-of-strings and the
 * `*`-alongside-others rejection to `config/validation-helpers/regex-glob-matchers.js`;
 * `/…/`, `/…/i`, `!`, and the positives-OR / negatives-AND rule to
 * `util/string-match.js` (`matchRegexOrGlob`, `matchRegexOrGlobList`).
 */
export const PATTERN_MATCHING_NOTE =
  "Pattern option: entries must be an array of strings, matched as globs, or as regexes when " +
  "written `/…/` (`/…/i` for case-insensitive). A leading `!` negates an entry. In a list, at " +
  "least one positive entry must match, and every negative entry must also match. `*` matches " +
  `everything and is rejected alongside other patterns. ${STRING_PATTERN_MATCHING_DOCS_URL}`;

const SINGLE_PATTERN_RULE =
  "A single string, not a list: a glob, or a regex when written `/…/` (`/…/i` for " +
  "case-insensitive). A leading `!` negates it.";

/**
 * `patternMatch` options whose matcher is not `matchRegexOrGlob(List)`, so the shared note
 * would be wrong. `option-docs.test.ts` forces every such option to be classified.
 */
export const PATTERN_RULES: Readonly<Record<string, string>> = {
  // workers/repository/update/branch/execute-post-upgrade-commands.js
  allowedCommands:
    "Each entry is raw regular-expression source, tested unanchored against the compiled " +
    "command. Write `^cmd$` without surrounding slashes; globs and `!` do not work. Global " +
    "config only.",
  // workers/repository/extract/file-match.js
  ignorePaths:
    "A file is skipped if ANY entry is a substring of its path or matches as a minimatch glob. " +
    "No `/regex/`. A leading `!` is not an exception: `!test/**` ignores nearly every other " +
    "file. Not mergeable: your list replaces the inherited one.",
  includePaths: "Exact path or minimatch glob; no `/regex/`, no `!` exceptions.",
  // workers/repository/update/branch/commit.js
  excludeCommitPaths: "Minimatch glob only; no `/regex/`, no `!` exceptions.",
  // workers/repository/process/index.js (`unfoldBaseBranches`)
  baseBranchPatterns:
    "Each entry is a `/…/` (or `/…/i`) regex matched against the existing branches, `$default`, " +
    "or else an exact branch name; globs do not work. `!/…/` adds every non-matching branch, it " +
    "does not subtract.",
  // workers/repository/extract/file-match.js (`getMatchingFiles`)
  managerFilePatterns:
    "Each entry is a glob or `/…/` regex applied on its own; a file matching any entry is used. " +
    "`!` does not exclude: `!x/**` adds every other file. Use ignorePaths to exclude.",
  // util/package-rules/{current,new}-value.js
  matchCurrentValue: SINGLE_PATTERN_RULE,
  matchNewValue: SINGLE_PATTERN_RULE,
};

export const TEMPLATING_NOTE =
  "The value may contain Renovate template expressions (`{{depName}}` and friends), compiled " +
  `before use. ${TEMPLATES_DOCS_URL}`;

export const REQUIRED_IF_NOTE =
  "This requirement is declared in Renovate's option table; the pinned validator does not " +
  "enforce it, so leaving the option out is not reported as an error.";

/**
 * A version-pinned citation for the option table itself. `url` on each doc
 * points at docs.renovatebot.com, which serves LATEST and silently drifts from
 * the pin; this one is immutable.
 *
 * Renovate ships no per-option version history — no `since`, no changelog in
 * the package — so neither this nor anything else here can say when an option
 * appeared or last changed. That ceiling is upstream's, and it is stated out
 * loud in `rcd docs --help` and the MCP tool description rather than papered
 * over with an always-null field.
 */
export const optionsSourceUrl = `https://www.npmjs.com/package/renovate/v/${renovateVersion}`;

/**
 * `$schema` is a JSON Schema keyword, not a Renovate config option — it's
 * absent from `getOptions()` and Renovate's validator explicitly ignores it
 * (see `ignoredNodes` in its validation module) rather than rejecting it.
 * Modeled by hand so it renders like any other known key instead of tripping
 * the unknown-option styling (roadmap 026). `unrestricted` because the
 * ignore-list is consulted at every nesting level, not just the root.
 */
const SCHEMA_OPTION: OptionDoc = {
  name: "$schema",
  description:
    "Points editors at Renovate's JSON schema for autocomplete and inline validation; ignored by Renovate itself.",
  type: "string",
  placement: { kind: "unrestricted" },
  url: "https://docs.renovatebot.com/config-overview/",
};

/**
 * Upstream fields deliberately NOT forwarded, so nobody re-litigates them:
 *
 * - `env` (93 entries) and `cli` (261) carry no names — every entry is a
 *   `false` opt-out, never an env-var or flag name. There is nothing to show.
 * - `autogenerated` (118), `additionalProperties` (10) and
 *   `replaceLineReturns` (2) drive Renovate's docs-site and JSON-schema
 *   generation. They describe no user-visible config behavior.
 */

/** Upstream sets these flags only to `true`; a `false` is the default and says
 *  nothing, so it must not become a rendered line. */
function flag(value: boolean | undefined): true | undefined {
  return value === true ? true : undefined;
}

/** Upstream's `any` scope is its spelling of "anywhere": its validator skips
 *  the parent check for such an option, so here it is unrestricted too, not a
 *  list of every container. */
function allowedParentsOf(option: {
  parents?: readonly string[];
  scopes?: readonly string[];
}): readonly string[] | undefined {
  return option.scopes?.includes("any") ? undefined : getAllowedParents(option);
}

function placementOf(parents: readonly string[] | undefined): OptionPlacement {
  if (!parents) {
    return { kind: "unrestricted" };
  }
  return {
    kind: "restricted",
    parents: parents.filter((parent) => parent !== ".").toSorted(),
    topLevel: parents.includes("."),
  };
}

function notesFor(option: {
  name: string;
  patternMatch?: boolean;
  supportsTemplating?: boolean;
  requiredIf?: unknown;
}): readonly string[] | undefined {
  const notes: string[] = [];
  if (option.patternMatch) {
    notes.push(PATTERN_RULES[option.name] ?? PATTERN_MATCHING_NOTE);
  }
  if (option.supportsTemplating) {
    notes.push(TEMPLATING_NOTE);
  }
  if (option.requiredIf) {
    notes.push(REQUIRED_IF_NOTE);
  }
  return notes.length > 0 ? notes : undefined;
}

let freeFormOptions: ReadonlySet<string> | undefined;

/** Whether the user chooses the keys of this object option, so they are not option names. */
export function isFreeFormOption(name: string): boolean {
  freeFormOptions ??= new Set(
    getOptions()
      .filter(
        (option) =>
          option.freeChoice === true ||
          (option.type === "object" && Boolean(option.additionalProperties)),
      )
      .map((option) => option.name),
  );
  return freeFormOptions.has(name);
}

let cached: OptionIndex | undefined;

/** Builds (once) an index of renovate's own option metadata for hover docs. */
export function getOptionIndex(): OptionIndex {
  if (cached) {
    return cached;
  }
  const options = new Map<string, OptionDoc>();
  options.set(SCHEMA_OPTION.name, SCHEMA_OPTION);
  const containers = new Map<string, string[]>();
  for (const option of getOptions()) {
    const parents = allowedParentsOf(option);
    const page = option.globalOnly ? "self-hosted-configuration" : "configuration-options";
    options.set(option.name, {
      name: option.name,
      description: option.description,
      type: option.type,
      subType: "subType" in option ? option.subType : undefined,
      default: option.default,
      allowedValues: option.allowedValues,
      supportedManagers: option.supportedManagers,
      supportedPlatforms: option.supportedPlatforms,
      globalOnly: option.globalOnly,
      experimental: option.experimental,
      experimentalDescription: option.experimentalDescription,
      experimentalIssueUrls: option.experimentalIssues?.map(
        (issue) => `https://github.com/renovatebot/renovate/issues/${issue}`,
      ),
      deprecationMsg: option.deprecationMsg,
      advancedUse: option.advancedUse,
      placement: placementOf(parents),
      patternMatch: flag(option.patternMatch),
      patternRule: PATTERN_RULES[option.name],
      runtimeNotes: RUNTIME_NOTES[option.name],
      allowNegative: flag(option.allowNegative),
      supportsTemplating: flag(option.supportsTemplating),
      stage: option.stage,
      requiredIf: option.requiredIf,
      inheritConfigSupport: flag(option.inheritConfigSupport),
      allowString: flag(option.allowString),
      freeChoice: flag(option.freeChoice),
      // `format` lives on the string and string-array members of the union
      // only, so it needs the same narrowing `subType` already gets.
      format: "format" in option ? option.format : undefined,
      mergeable: flag(option.mergeable),
      notes: notesFor(option),
      url: `https://docs.renovatebot.com/${page}/#${option.name.toLowerCase()}`,
    });
    for (const parent of parents ?? []) {
      if (parent !== ".") {
        const children = containers.get(parent);
        if (children) {
          children.push(option.name);
        } else {
          containers.set(parent, [option.name]);
        }
      }
    }
  }
  // Second pass: the container facts belong ON the doc, so no call site has to
  // re-derive them (and no two call sites can disagree about them).
  for (const [parent, children] of containers) {
    children.sort();
    const doc = options.get(parent);
    if (doc) {
      options.set(parent, { ...doc, isContainer: true, childOptions: children });
    }
  }
  cached = { options, containers };
  return cached;
}

/** Unset, or an empty container: Renovate's "nothing configured". */
function isBlank(value: unknown): boolean {
  return isNullOrUndefined(value) || ["[]", "{}", '""'].includes(jsonText(value));
}

/**
 * The runtime notes for the options whose value a config moved off Renovate's default, in any
 * of the given per-dependency configs; `undefined` when there are none.
 */
export function runtimeNotesFor(
  ...configs: readonly Record<string, unknown>[]
): Record<string, string> | undefined {
  const { options } = getOptionIndex();
  const entries = Object.entries(RUNTIME_NOTES).filter(([name]) => {
    const fallback = options.get(name)?.default;
    return configs.some(
      (config) => !isBlank(config[name]) && jsonText(config[name]) !== jsonText(fallback),
    );
  });
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
