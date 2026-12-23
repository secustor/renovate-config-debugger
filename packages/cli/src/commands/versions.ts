import type { DependencyDescriptor } from "@renovate-config-debugger/engine";
import type {
  EffectiveRangeStrategy,
  VersionCandidate,
  VersionCheck,
} from "@renovate-config-debugger/engine/check-versions";
import { jsonText } from "@renovate-config-debugger/engine/json";
import { stringOption } from "../args";
import { readDependency } from "../dep";
import { CliError } from "../io";
import { emitJson, emitLines } from "../output";
import { parseKeys } from "../projections/config-view";
import { askVersions } from "../questions/versions";
import { defineRunCommand } from "../run-command";
import { INPUT_OPTIONS, refusalNote, wouldRefuse } from "../run-input";

function candidateLines(candidate: VersionCandidate): string[] {
  const { version, comparedAs, outcome, droppedBy, reason, updateType, newValue } = candidate;
  const name = comparedAs === undefined ? version : `${version} (read as ${comparedAs})`;
  const verdict =
    droppedBy === undefined
      ? `${outcome}: ${updateType}, new value ${jsonText(newValue ?? null)}`
      : `dropped by ${droppedBy}`;
  return [
    `  ${name} — ${verdict}`,
    `      ${reason}`,
    ...(candidate.warnings ?? []).map((warning) => `      warning: ${warning}`),
  ];
}

function strategyText({ configured, effective }: EffectiveRangeStrategy): string {
  return configured === effective ? configured : `${configured}, which means ${effective} here`;
}

function answerLines(check: VersionCheck): string[] {
  const { versioning, versioningSource, rangeStrategy, currentVersion, stopped, pin } = check;
  const options = Object.entries(check.options).map(([key, value]) => `${key}=${jsonText(value)}`);
  return [
    `versioning ${versioning} (from ${versioningSource})`,
    ...(rangeStrategy ? [`rangeStrategy ${strategyText(rangeStrategy)}`] : []),
    `options ${options.join(", ")}`,
    ...(currentVersion === undefined ? [] : [`current version ${currentVersion}`]),
    "",
    ...(stopped === undefined ? [] : [`The lookup stops: ${stopped}.`]),
    ...check.candidates.flatMap(candidateLines),
    ...(pin === undefined ? [] : [`  Renovate also pins the range to "${pin}"`]),
    "",
    ...[...(rangeStrategy?.note ? [rangeStrategy.note] : []), ...check.notes].map(
      (note) => `note: ${note}`,
    ),
    check.notModelled,
  ];
}

export const versionsCommand = defineRunCommand<{
  dep: DependencyDescriptor;
  candidates: string[];
}>({
  name: "versions",
  summary: "which of these versions would Renovate offer, and what would it write",
  usage: [
    `versions [file] --dep '{"depName":"react","manager":"npm","datasource":"npm","currentValue":"^17.0.0"}' --candidates 17.0.2,18.0.0`,
  ],
  details: [
    "Runs Renovate's own version filters and new-value code on versions you name,",
    "with the options the config gives the dependency. For each version it prints",
    "the first filter that dropped it, or the update type and the new value.",
    "",
    "`--candidates` takes the versions as the registry spells them, prefix and",
    "suffix included. Set `manager`, `datasource`, `currentValue` and, for a",
    "range, `lockedVersion` or `currentVersion` in `--dep`: they decide the",
    "versioning, the rangeStrategy and what counts as newer.",
    "",
    "Nothing is looked up in a registry. The last line of the answer names what",
    "a real run also checks.",
  ],
  options: [...INPUT_OPTIONS, "dep", "dep-file", "candidates", "format"],
  async prepare(args) {
    const candidates = parseKeys(stringOption(args, "candidates"));
    if (!candidates) {
      throw new CliError("--candidates is required, e.g. --candidates 17.0.2,18.0.0");
    }
    return { dep: await readDependency(args, "dep", "dep-file"), candidates };
  },
  async answer({ io, format, prepared: { dep, candidates }, result }) {
    const check = await askVersions({
      finalConfig: result.finalConfig,
      dep,
      candidates,
      transport: "cli",
    });
    const refused = wouldRefuse(result);
    const refusal = refusalNote(refused ? ["the config"] : []);
    if (format === "json") {
      emitJson(io, {
        dep,
        ...check,
        wouldRefuse: refused,
        ...(refusal ? { exitNote: refusal } : {}),
      });
    } else {
      emitLines(io, [...answerLines(check), ...(refusal ? ["", refusal] : [])]);
    }
  },
});
