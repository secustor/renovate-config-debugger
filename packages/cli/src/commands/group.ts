import type { DependencyDescriptor } from "@renovate-config-debugger/engine";
import { emitJson, emitLines } from "../output";
import { INPUT_OPTIONS, refusalNote, wouldRefuse } from "../run-input";
import { readDependencies } from "../dep";
import { groupTallyLines } from "../projections/group";
import { runtimeNoteLines } from "../projections/simulate";
import { askGroup, type GroupUpdate } from "../questions/group";
import { askSimulation } from "../questions/simulate";
import { defineRunCommand } from "../run-command";

/**
 * Roadmap 074: "given these pending updates, which groups form, and would each
 * meet its `minimumGroupSize`?" — the batch-level question `simulate` cannot
 * answer one dependency at a time. The per-member gap notes and the
 * blind-tally correction live in the projection, shared with `simulate_group`.
 */

export const groupCommand = defineRunCommand<DependencyDescriptor[]>({
  name: "group",
  summary: "which updates share a branch, and does each group meet its minimumGroupSize",
  usage: [
    `group [file] --dep '{"depName":"a","updateType":"minor"}' --dep '{"depName":"b","updateType":"minor"}'`,
    "group [file] --deps-file updates.json",
  ],
  details: [
    "Simulates every update you supply (the same evaluation `simulate` runs),",
    "computes the branch each one lands in with Renovate's own code, and tallies",
    "the branches: which updates share one PR, and whether the members you",
    "supplied alone reach its `minimumGroupSize`. `--dep` repeats, one per update, or",
    "`--deps-file` names a JSON array of the same objects — strict JSON, where",
    "an inline `--dep` also takes JSON5.",
    "",
    "The tally is over YOUR list — Renovate evaluates minimumGroupSize against",
    "the repository's real pending updates, so `wouldForm: false` here means",
    '"these updates alone don\'t reach it", not "this group can never form".',
    "One groupName can give several branches (major updates, replacements, lock",
    "file maintenance); the first line then says so, and `splits` lists them.",
    'Give an update `"pending":true` when minimumReleaseAge still holds it back:',
    "Renovate leaves it out of the branch and the count, unless all are pending.",
    "Set `newValue`, because branch names contain the new major version.",
  ],
  options: [...INPUT_OPTIONS, "dep", "deps-file", "format"],
  prepare: (args) => readDependencies(args),
  async answer({ io, format, prepared: deps, result }) {
    const simulated: GroupUpdate[] = [];
    for (const dep of deps) {
      simulated.push({
        dep,
        sim: await askSimulation({ finalConfig: result.finalConfig, dep, transport: "cli" }),
      });
    }
    const { tally, gaps, inputNotes, notes, runtimeNotes } = await askGroup({
      updates: simulated,
      finalConfig: result.finalConfig,
      transport: "cli",
    });
    const refused = wouldRefuse(result);
    const refusal = refusalNote(refused ? ["the config"] : []);
    if (format === "json") {
      emitJson(io, {
        ...tally,
        notes,
        ...(runtimeNotes ? { runtimeNotes } : {}),
        wouldRefuse: refused,
        ...(refusal ? { exitNote: refusal } : {}),
      });
    } else {
      emitLines(io, [
        ...groupTallyLines(tally, gaps),
        ...inputNotes.map((note) => `note: ${note}`),
        ...gaps.map((gap) => `note: ${gap}`),
        ...runtimeNoteLines(runtimeNotes),
        ...(refusal ? ["", refusal] : []),
      ]);
    }
  },
});
