import { errorMessage } from "./errors";
import { isNonEmptyString, isPlainObject, isString } from "./is";
import { jsonText } from "./json";
import { enqueueEngineTask } from "./pipeline";
import {
  filterConfig,
  getVersioningApi,
  GlobalConfig,
  loadBranchTexts,
  memCache,
  templateConfigOptions,
  templateFields,
  type VersioningApi,
} from "./renovate-adapter";
import { isMultiBaseBranch } from "./simulate-base";
import { derivedFields, newVersionParts } from "./simulate-branch";
import type { SimulationResult } from "./simulate-package-rules";
import { templateVariables } from "./template-variables";

export { type Replacement, type ReplacementOutcome, resolveReplacement } from "./replacement";

/**
 * The commit message, PR title and PR table of one branch, from Renovate's own
 * `generateBranchConfig` on the configs the simulator produced. What only a
 * registry or a repository knows is shown as a `{field}` placeholder.
 *
 * Only the CLI imports this (`./render-branch`), so it stays out of the app bundle.
 */

type Config = Record<string, unknown>;

export interface RenderedTitle {
  semanticCommits: "enabled" | "disabled";
  /** The whole message, `commitBody` included. */
  commitMessage: string;
  prTitle: string;
}

export interface RenderedBranch {
  /** Two entries when `semanticCommits` is `auto`: Renovate then decides from the
   *  repository's commits. */
  titles: RenderedTitle[];
  /** The "This PR contains the following updates" table, as Markdown. */
  prTable: string;
  /** What the titles read and the updates lack; shown as `{field}`. */
  missing: string[];
  notes: string[];
}

/** Why there is no text: the updates say too little, or Renovate would throw. */
export type RenderOutcome = RenderedBranch | { notRendered: string };

export interface RenderInput {
  /** The effective config (a run's `finalConfig`). */
  config: Config;
  /** The updates of one branch, as the simulator left them. */
  updates: readonly Pick<
    SimulationResult,
    "rawFinalConfig" | "branch" | "effectiveRangeStrategy"
  >[];
}

type BranchTexts = Awaited<ReturnType<typeof loadBranchTexts>>;

/** What the lookup adds to an update, by the kind of update that gets it. */
const DEPENDENCY_FIELDS = [
  "currentValue",
  "currentVersion",
  "currentVersionAgeInDays",
  "currentVersionTimestamp",
  "datasource",
  "depName",
  "depType",
  "packageScope",
  "references",
  "releaseTimestamp",
  "sourceRepo",
  "sourceRepoName",
  "sourceRepoOrg",
  "sourceRepoSlug",
  "sourceUrl",
];
const VERSION_FIELDS = [
  "newDigest",
  "newMajor",
  "newMinor",
  "newPatch",
  "newVersion",
  "newVersionAgeInDays",
];
const PIN_FIELDS = ["newMajor", "newVersion"];
/** Fields a real update can lack as well, so a template may test for them. */
const OPTIONAL_FIELDS = [
  "currentDigest",
  "currentVersionAgeInDays",
  "currentVersionTimestamp",
  "depType",
  "newDigest",
  "newVersionAgeInDays",
  "packageScope",
  "references",
  "releaseTimestamp",
  "sourceRepo",
  "sourceRepoName",
  "sourceRepoOrg",
  "sourceRepoSlug",
  "sourceUrl",
];
/** Known only to a run in a repository. */
const RUN_FIELDS = [
  "baseBranch",
  "gitAuthor",
  "manager",
  "packageFile",
  "packageFileDir",
  "parentDir",
  "parentOrg",
  "platform",
  "repository",
  "topLevelOrg",
];

function absentFields({ updateType }: Config): string[] {
  switch (updateType) {
    case "lockFileMaintenance":
      return [];
    case "replacement":
      return [...DEPENDENCY_FIELDS, "currentDigest"];
    case "digest":
      return [...DEPENDENCY_FIELDS, "currentDigest", "newDigest"];
    case "pinDigest":
      return [...DEPENDENCY_FIELDS, "newDigest"];
    case "pin":
      return [...DEPENDENCY_FIELDS, "currentDigest", ...PIN_FIELDS];
    default:
      return [...DEPENDENCY_FIELDS, "currentDigest", ...VERSION_FIELDS];
  }
}

/** The leading digit makes Renovate treat it as a version (`v` prefix, no group
 *  suffix); the id keeps two unknown versions apart. */
const placeholder = (field: string, id: number): string => `0unset${id}x${field}x`;

const PLACEHOLDER = /0unset\d+x([a-z]+)x/gi;

function versioningOf({ versioning }: Config): VersioningApi {
  return getVersioningApi(isString(versioning) ? versioning : undefined);
}

/** The version a value stands for, or undefined when it can stand for several:
 *  a range, or a short tag such as `v4`. */
function exactVersion(value: unknown, config: Config): string | undefined {
  const api = versioningOf(config);
  if (!isString(value) || !api.isVersion(value)) {
    return undefined;
  }
  if (api.valueToVersion) {
    // Upstream drops the suffix only for a datasource that has digests.
    return config.datasource === "docker"
      ? api.valueToVersion(value)
      : value.includes("-")
        ? undefined
        : value;
  }
  return /\d+\.\d+\.\d+/.test(value) ? value : undefined;
}

/** The fields upstream `lookupUpdates` and `generateUpdate` put on an update. */
function lookupFields(config: Config, strategy: string | undefined): Config {
  const { updateType, currentValue, newValue } = config;
  if (updateType === "lockFileMaintenance") {
    return {};
  }
  const current: Config = {
    currentVersion:
      config.lockedVersion ?? config.currentVersion ?? exactVersion(currentValue, config),
  };
  if (updateType === "replacement") {
    return current;
  }
  if (updateType === "digest" || updateType === "pinDigest") {
    return { ...current, newValue: newValue ?? currentValue };
  }
  const newVersion = config.newVersion ?? exactVersion(newValue, config);
  const parts = { ...current, ...newVersionParts(config), newVersion };
  if (updateType === "pin") {
    return { ...parts, newMinor: undefined };
  }
  const api = versioningOf(config);
  const isLockfileUpdate = strategy === "update-lockfile" && currentValue === newValue;
  const newPatch =
    isString(newVersion) && api.isVersion(newVersion) ? api.getPatch(newVersion) : undefined;
  return {
    ...parts,
    newPatch,
    ...(isLockfileUpdate ? { isLockfileUpdate } : {}),
    ...(isString(newValue) && !api.isVersion(newValue) ? { isRange: true } : {}),
    isSingleVersion: isLockfileUpdate || (isString(newValue) && api.isSingleVersion(newValue)),
  };
}

/** One update as upstream `flattenUpdates` returns it, with placeholders. */
function upgradeOf(
  { rawFinalConfig, branch, effectiveRangeStrategy }: RenderInput["updates"][number],
  hasBaseBranches: boolean,
  id: number,
): Config {
  const { packageRules: _rules, vulnerabilityAlerts: _alerts, ...raw } = rawFinalConfig;
  const flattened: Config = {
    ...raw,
    ...lookupFields(raw, effectiveRangeStrategy?.effective),
    ...(raw.updateType === "lockFileMaintenance" ? {} : derivedFields(raw)),
    branchName: branch?.branchName,
    groupName: branch?.groupName ?? branch?.ignoredGroupName ?? null,
    ...(branch?.groupSlug === undefined ? {} : { groupSlug: branch.groupSlug }),
    ...(branch?.pending ? { pendingChecks: true } : {}),
    ...(hasBaseBranches ? { hasBaseBranches } : {}),
  };
  const isUnset = (field: string) => (flattened[field] ?? null) === null;
  for (const field of absentFields(flattened).filter(isUnset)) {
    flattened[field] = placeholder(field, id);
    if (field.endsWith("Digest")) {
      flattened[`${field}Short`] = placeholder(`${field}Short`, id);
    }
  }
  const runFields = RUN_FIELDS.filter(isUnset);
  const upgrade = filterConfig(flattened, "branch");
  for (const field of runFields) {
    upgrade[field] = placeholder(field, id);
  }
  // The registry's links around both names are left out; the notes say so.
  upgrade.depNameLinked = upgrade.depName;
  upgrade.newNameLinked = upgrade.newName;
  return upgrade;
}

const isPlaceholder = (value: unknown): boolean => isString(value) && /^0unset\d+x/.test(value);

/** Most managers have no dependency type; Renovate then drops the column. */
function withoutUnknownType(upgrade: Config): Config {
  return isPlaceholder(upgrade.depType) ? { ...upgrade, depType: undefined } : upgrade;
}

type Texts = Pick<RenderedBranch, "titles" | "prTable">;

class Renderer {
  constructor(
    private readonly upstream: BranchTexts,
    private readonly variants: readonly RenderedTitle["semanticCommits"][] | undefined,
  ) {}

  /** `change` edits each upgrade first. */
  texts(upgrades: readonly Config[], change: (upgrade: Config) => Config = (u) => u): Texts {
    const { generateBranchConfig, compileCommitBody, getPrUpdatesTable } = this.upstream;
    const generate = (semanticCommits?: string) =>
      generateBranchConfig(
        upgrades.map((upgrade) =>
          change({ ...upgrade, ...(semanticCommits ? { semanticCommits } : {}) }),
        ),
      );
    const branches = this.variants?.map(generate) ?? [generate()];
    const [first] = branches;
    const table = first
      ? { ...first, upgrades: first.upgrades.map(withoutUnknownType) }
      : undefined;
    const [, ...rows] = (table ? getPrUpdatesTable(table) : "").trim().split("\n\n");
    return {
      titles: branches.map((branch) => ({
        semanticCommits: branch.semanticCommits === "enabled" ? "enabled" : "disabled",
        commitMessage: compileCommitBody(branch, branch.commitMessage, branch),
        prTitle: branch.prTitle,
      })),
      prTable: rows.join("\n\n"),
    };
  }
}

function withoutField(upgrade: Config, field: string): Config {
  // Upstream clears isRange once it knows a semver version.
  if (field === "newVersion") {
    return { ...upgrade, isRange: false };
  }
  const { [field]: _field, [`${field}Short`]: _short, ...rest } = upgrade;
  return rest;
}

/** The absent fields a text shows, or that an `{{#if}}` in it reads. */
function missingFields(
  renderer: Renderer,
  upgrades: readonly Config[],
  titles: readonly RenderedTitle[],
): string[] {
  const shown = jsonText(titles);
  const absent = new Set(
    upgrades.flatMap((upgrade) =>
      Object.keys(upgrade).filter((key) => isPlaceholder(upgrade[key])),
    ),
  );
  const visible = new Set(
    [...shown.matchAll(PLACEHOLDER)].map(([, name = ""]) => name.toLowerCase()),
  );
  const changesText = (field: string) =>
    (field === "newVersion" || OPTIONAL_FIELDS.includes(field)) &&
    jsonText(
      renderer.texts(upgrades, (upgrade) =>
        isPlaceholder(upgrade[field]) ? withoutField(upgrade, field) : upgrade,
      ).titles,
    ) !== shown;
  return [...absent]
    .filter((field) => visible.has(field.toLowerCase()) || changesText(field))
    .toSorted();
}

const TITLE_OPTIONS = /^(?:commit|prTitle$|semanticCommitScope$)/;

/** What Renovate leaves empty in the texts, or this tool does. */
function templateNotes(upgrades: readonly Config[]): string[] {
  const templates = upgrades.flatMap((upgrade) =>
    Object.entries({ ...upgrade, ...(isPlainObject(upgrade.group) ? upgrade.group : {}) })
      .filter(([key]) => TITLE_OPTIONS.test(key))
      .map(([, value]) => value)
      .filter(isString),
  );
  const unknown = new Set(
    templates
      .flatMap(templateVariables)
      .filter((name) => !(name in templateFields) && !templateConfigOptions.includes(name)),
  );
  return [
    ...(unknown.size > 0
      ? [
          `the templates read ${[...unknown].map((name) => `\`${name}\``).join(", ")}, which Renovate does not ` +
            "offer to templates: it renders as empty text",
        ]
      : []),
    ...(templates.some((template) => /\{\{[^}]*\benv\./.test(template))
      ? ["a template reads `env`, which is empty here"]
      : []),
  ];
}

function notesOf(upgrades: readonly Config[], automatic: boolean): string[] {
  return [
    ...(automatic
      ? [
          "`semanticCommits` is `auto` at the top level: Renovate uses the semantic form when most of the repository's " +
            "recent commits have it" +
            (upgrades.some(({ semanticCommits }) => semanticCommits !== "auto")
              ? ", and ignores the value a packageRule sets"
              : ""),
        ]
      : []),
    ...templateNotes(upgrades),
    "`prTable` leaves out the links Renovate adds to package names and the platform's own Markdown changes",
  ];
}

/** A replacement has no newVersion, so its title loses the value next to a version update. */
function replacementNotes(renderer: Renderer, upgrades: readonly Config[], texts: Texts): string[] {
  if (upgrades.every(({ updateType }) => updateType !== "replacement")) {
    return [];
  }
  const beside = renderer.texts(upgrades, (upgrade) => ({ ...upgrade, isSingleVersion: true }));
  const [title] = beside.titles;
  return title && title.prTitle !== texts.titles[0]?.prTitle
    ? [
        `if Renovate also finds a version update to an exact version for this dependency, the title is "${title.prTitle}"`,
      ]
    : [];
}

const NO_NEW_VALUE: ReadonlySet<string> = new Set([
  "digest",
  "pinDigest",
  "lockFileMaintenance",
  "replacement",
]);

/** Without these, even the wording of the title is unknown. */
function gap(update: Config): string | undefined {
  const { updateType, newValue, newName, depName, versioning } = update;
  if (isString(versioning) && versioning.split(":")[0] === "conda") {
    return "this tool has no conda versioning; Renovate has";
  }
  if (!isNonEmptyString(updateType)) {
    return "updateType is unknown: set it, or currentValue and newValue";
  }
  const name = isString(depName) ? `${depName}: ` : "";
  if (updateType === "replacement" && newName === undefined) {
    return `${name}no option configures a replacement for this dependency; set newName and newValue on the update`;
  }
  return newValue === undefined && !NO_NEW_VALUE.has(updateType)
    ? `${name}set newValue on the update`
    : undefined;
}

const PLACEHOLDER_FIELDS = [
  ...DEPENDENCY_FIELDS,
  ...VERSION_FIELDS,
  ...RUN_FIELDS,
  "newName",
  "newDigestShort",
  "currentDigest",
  "currentDigestShort",
];

/** By name and not by case, because Renovate can lower-case a title. */
const reveal = (text: string): string =>
  text.replace(
    PLACEHOLDER,
    (_match, name: string) =>
      `{${PLACEHOLDER_FIELDS.find((field) => field.toLowerCase() === name.toLowerCase()) ?? name}}`,
  );

async function render({ config, updates }: RenderInput): Promise<RenderOutcome> {
  const raw = updates.map(({ rawFinalConfig }) => rawFinalConfig);
  const reason = raw.map(gap).find(isNonEmptyString);
  if (reason !== undefined || updates.length === 0) {
    return { notRendered: reason ?? "no update" };
  }
  const automatic = (config.semanticCommits ?? "auto") === "auto";
  const hasBaseBranches = isMultiBaseBranch(config);
  // The same package at the same value has one version, in however many files.
  const keys = raw.map(({ depName, newValue }) => `${String(depName)}\n${String(newValue)}`);
  try {
    // Upstream `branchifyUpgrades` hands them over in reverse.
    const upgrades = updates
      .map((update, index) => upgradeOf(update, hasBaseBranches, keys.indexOf(keys[index] ?? "")))
      .toReversed();
    const renderer = new Renderer(
      await loadBranchTexts(),
      automatic ? ["disabled", "enabled"] : undefined,
    );
    const texts = renderer.texts(upgrades);
    const missing = missingFields(renderer, upgrades, texts.titles);
    const notes = [...notesOf(raw, automatic), ...replacementNotes(renderer, upgrades, texts)];
    return {
      titles: texts.titles.map((title) => ({
        ...title,
        commitMessage: reveal(title.commitMessage),
        prTitle: reveal(title.prTitle),
      })),
      prTable: reveal(texts.prTable),
      missing,
      notes: notes.map(reveal),
    };
  } catch (err) {
    return { notRendered: `a real Renovate run would throw here (${errorMessage(err)})` };
  }
}

/** Renders the texts of the branch that `updates` share. */
export function renderBranch(input: RenderInput, signal?: AbortSignal): Promise<RenderOutcome> {
  return enqueueEngineTask(async () => {
    try {
      memCache.init();
      GlobalConfig.set({} as Parameters<typeof GlobalConfig.set>[0]);
      return await render(input);
    } finally {
      GlobalConfig.reset();
      memCache.reset();
    }
  }, signal);
}
