import { validatedConfigOf } from "@renovate-config-debugger/app/headless";
import {
  isFreeFormOption,
  type PipelineInput,
  type PresetNode,
  renovateVersion,
  type TraceResult,
} from "@renovate-config-debugger/engine";
import { isPlainObject, isString } from "@renovate-config-debugger/engine/is";
import {
  type AvailabilityKind,
  loadVersionAvailability,
  type VersionAvailabilityFile,
} from "../generated-data";
import { CliError } from "../io";
import { compareVersions, inRange, plainVersion } from "../version-range";

/** "Which names in this config does the user's own Renovate version not know?" */
export interface VersionGaps {
  targetVersion: string;
  /** `null` when nothing could be compared. */
  gaps: string[] | null;
  /** What was compared, or why nothing was. */
  note: string;
}

const LABELS: Readonly<Record<AvailabilityKind, string>> = {
  options: "option",
  values: "value",
  presets: "preset",
  managers: "manager",
  datasources: "datasource",
  versionings: "versioning",
};

/** Options whose strings name something other than one of their own allowed values. */
const NAMED_KINDS: Readonly<Record<string, AvailabilityKind>> = {
  enabledManagers: "managers",
  matchManagers: "managers",
  matchDatasources: "datasources",
  datasourceTemplate: "datasources",
  overrideDatasource: "datasources",
  versioning: "versionings",
  versioningTemplate: "versionings",
};

/** Checked before the run, so a typo does not cost one. */
export function parseTargetVersion(text: string): string {
  const version = plainVersion(text);
  if (!version) {
    throw new CliError(
      `"${text}" is not a full Renovate version — write it as major.minor.patch, e.g. 44.186.3`,
    );
  }
  return version;
}

/** Names per kind, as the generated table spells them. */
type Uses = Record<AvailabilityKind, Set<string>>;

const noUses = (): Uses => ({
  options: new Set(),
  values: new Set(),
  presets: new Set(),
  managers: new Set(),
  datasources: new Set(),
  versionings: new Set(),
});

/** Without parameters, and with the `default` group spelled as users write it. */
function presetName(preset: string): string {
  return preset.replace(/\(.*$/s, "").replace(/^default:/, ":");
}

function addStrings(uses: Uses, key: string, value: unknown): void {
  const kind = Object.hasOwn(NAMED_KINDS, key) ? NAMED_KINDS[key] : undefined;
  for (const text of [value].flat().filter(isString)) {
    if (key === "extends") {
      uses.presets.add(presetName(text));
    } else if (kind === "versionings") {
      uses.versionings.add(text.split(":")[0] ?? text);
    } else if (kind) {
      uses[kind].add(text);
    } else {
      uses.values.add(`${key}=${text}`);
    }
  }
}

function collect(value: unknown, uses: Uses, ownKeys = false): Uses {
  if (Array.isArray(value)) {
    for (const item of value) {
      collect(item, uses);
    }
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (!ownKeys) {
        uses.options.add(key);
        // A manager's block is keyed by its name.
        uses.managers.add(key);
        addStrings(uses, key, child);
      }
      collect(child, uses, !ownKeys && isFreeFormOption(key));
    }
  }
  return uses;
}

interface Layer {
  where: string;
  written: unknown;
  /** After Renovate's migrations: what it renamed is gone from here. */
  migrated: unknown;
}

function externalPresets(node: PresetNode): Layer[] {
  const { source, fetched, input, name } = node;
  // An internal preset comes with the user's Renovate, in that version's own form.
  const own =
    source?.presetSource && source.presetSource !== "internal" && fetched !== undefined
      ? [{ where: `preset ${name}`, written: fetched, migrated: input }]
      : [];
  return [...own, ...node.children.flatMap(externalPresets)];
}

function layersOf(
  result: TraceResult,
  input: Pick<PipelineInput, "globalConfig" | "inheritedConfig">,
): Layer[] {
  const parsed = result.events.find((e) => e.stage === "parse" && e.kind === "stage-complete");
  const { globalResolved, inheritedResolved } = result.layerConfigs ?? {};
  return [
    { where: "your config", written: parsed?.after, migrated: validatedConfigOf(result) },
    { where: "globalConfig", written: input.globalConfig, migrated: globalResolved },
    { where: "inheritedConfig", written: input.inheritedConfig, migrated: inheritedResolved },
    ...(result.presetTree ? externalPresets(result.presetTree) : []),
  ];
}

const KINDS = Object.keys(LABELS) as AvailabilityKind[];

function described(kind: AvailabilityKind, name: string): string {
  const [option, value] = kind === "values" ? name.split("=") : [];
  return value === undefined
    ? `${LABELS[kind]} \`${name}\``
    : `value \`${value}\` of \`${option ?? ""}\``;
}

/** `=*`: the versions in which the value's option took values the table cannot list. */
function openRange(
  table: VersionAvailabilityFile,
  kind: AvailabilityKind,
  name: string,
): string | undefined {
  const key = `${name.split("=")[0] ?? ""}=*`;
  return kind === "values" && Object.hasOwn(table.values, key) ? table.values[key] : undefined;
}

/** The versions that have the name, when `version` is not one of them. */
function missingRange(
  table: VersionAvailabilityFile,
  kind: AvailabilityKind,
  name: string,
  version: string,
): string | undefined {
  const range = Object.hasOwn(table[kind], name) ? table[kind][name] : undefined;
  const open = openRange(table, kind, name);
  return range === undefined ||
    inRange(version, range) ||
    (open !== undefined && inRange(version, open))
    ? undefined
    : range;
}

function wasRemoved(range: string, version: string): boolean {
  return [...range.matchAll(/<(\S+)/g)].some(([, end]) => compareVersions(version, end ?? "") >= 0);
}

export async function askVersionGaps(
  result: TraceResult,
  input: Pick<PipelineInput, "globalConfig" | "inheritedConfig">,
  targetVersion: string,
): Promise<VersionGaps> {
  const loaded = await loadVersionAvailability();
  if (!loaded.ok) {
    return { targetVersion, gaps: null, note: loaded.problem };
  }
  const table = loaded.data;
  if (
    compareVersions(targetVersion, table.firstVersion) < 0 ||
    compareVersions(targetVersion, renovateVersion) > 0
  ) {
    return {
      targetVersion,
      gaps: null,
      note:
        `Nothing was compared: only Renovate ${table.firstVersion} to ${renovateVersion} is ` +
        "known here.",
    };
  }

  const gaps = new Set<string>();
  for (const { where, written, migrated } of layersOf(result, input)) {
    const uses = collect(written, noUses());
    const kept = collect(migrated, noUses());
    for (const kind of KINDS) {
      for (const name of uses[kind]) {
        const range = missingRange(table, kind, name, targetVersion);
        // Renamed before the target version, which then migrates it as this one does.
        const renamed =
          range !== undefined && wasRemoved(range, targetVersion) && !kept[kind].has(name);
        if (range !== undefined && !renamed) {
          const open = openRange(table, kind, name);
          gaps.add(
            `${described(kind, name)} (${where}) does not exist in Renovate ${targetVersion}; ` +
              `it exists in ${range}` +
              (open === undefined
                ? ""
                : `. Renovate ${open} did not check this option's values, so the value may have ` +
                  "worked there"),
          );
        }
      }
    }
  }
  return {
    targetVersion,
    gaps: [...gaps],
    note:
      "Compares the names of options, presets, managers, datasources and versionings, and the " +
      "listed values of options. Not compared: behaviour, defaults, what a preset contains and " +
      `where an option may appear. The rest of this answer is for Renovate ${renovateVersion}.`,
  };
}
