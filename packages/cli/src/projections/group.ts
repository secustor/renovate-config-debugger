import type {
  DependencyDescriptor,
  SimulatedBranch,
  SimulationResult,
} from "@renovate-config-debugger/engine";
import type { RenderOutcome } from "@renovate-config-debugger/engine/render-branch";
import { isNumber } from "@renovate-config-debugger/engine/is";
import { plural } from "@renovate-config-debugger/app/headless";
import type { RunTransport } from "../run-input";
import { renderedLines } from "./render";

/**
 * Roadmap 074: the group-level answer over SEVERAL simulated updates.
 *
 * `simulate` is one-dependency-at-a-time by construction, so "would this group
 * actually reach its `minimumGroupSize`" was unanswerable — both replay-03
 * entry sessions on the 44529 scenario named exactly this gap, and their only
 * honest option was a hedge. This module is plain arithmetic over N existing
 * simulations.
 *
 * Renovate opens one PR per BRANCH, and counts `minimumGroupSize` per branch,
 * so that is what the tally counts. One `groupName` can give several branches.
 */

/** One simulated update, as the tally identifies it back to the caller. */
export interface GroupMember {
  depName?: string;
  updateType?: string;
  /** Set on ungrouped members; a group states it once. */
  branchName?: string;
  /** Set on ungrouped members whose own `minimumGroupSize` is above 1. */
  minimumGroupSize?: number;
  /** Set on ungrouped members Renovate holds back. */
  pending?: true;
}

export interface GroupView {
  branchName: string;
  /** Absent when the updates share a branch without a `groupName`. */
  groupName?: string;
  /** The final slug, with the prefix that splits off e.g. major updates. */
  groupSlug?: string;
  /** The updates Renovate counts. */
  members: GroupMember[];
  size: number;
  /** Updates held back by `minimumReleaseAge`, which Renovate leaves out. When
   *  every update of the branch is pending, they are in `members` as well. */
  pending?: GroupMember[];
  /** The gate the verdict is measured against — the largest value any member
   *  carries, as Renovate picks it (see `minimumGroupSizeValues`). */
  minimumGroupSize: number;
  /** Present only when members carry DIFFERENT values. */
  minimumGroupSizeValues?: number[];
  /** `size >= minimumGroupSize`, and not every update is pending — whether the
   *  branch opens with these updates alone. */
  wouldForm: boolean;
  /** The claim in one citable sentence. */
  verdict: string;
  /** The commit message and PR title of the branch. */
  rendered?: RenderOutcome;
}

/** One `groupName` that did not put its updates in one branch. */
export interface GroupSplit {
  groupName: string;
  branches: string[];
  /** Why, one reason per kind of update that is kept apart. */
  reasons: string[];
}

export interface GroupTally {
  /** The whole answer in one sentence; a split group leads it. */
  verdict: string;
  updates: number;
  groups: GroupView[];
  splits: GroupSplit[];
  /** Updates that share a branch with no other one — each gets its own PR. */
  ungrouped: GroupMember[];
  /** Updates the config turns off; Renovate counts them nowhere. */
  notRaised: GroupMember[];
  notes: string[];
}

const SCOPE_NOTE =
  "This tally is over the updates YOU supplied — Renovate evaluates minimumGroupSize against " +
  "the repository's real pending updates at run time, so a group that would wait here can " +
  "still form when more updates are pending.";

const BRANCH_NOTE =
  "Membership is by branch name, computed with Renovate's own code: updates with one groupName " +
  "can land in several branches, and each branch is one PR with its own minimumGroupSize count. " +
  "A branch that already exists is not held by minimumGroupSize.";

const PENDING_NOTE =
  "`pending` assumes `internalChecksFilter: strict`, Renovate's default. A pending update joins " +
  "the branch when its minimumReleaseAge has passed.";

/** One update plus the slice of its simulation the tally reads — structural,
 *  so a test hands in the config without fabricating a whole result. */
export interface SimulatedUpdate {
  dep: DependencyDescriptor;
  sim: Pick<SimulationResult, "finalDependencyConfig" | "branch">;
}

interface BranchedUpdate {
  member: GroupMember;
  config: Record<string, unknown>;
  branch: SimulatedBranch;
}

/** `Map.groupBy`, which the ES2023 library this repository targets lacks. */
function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    out.set(key, [...(out.get(key) ?? []), item]);
  }
  return out;
}

function memberOf(dep: DependencyDescriptor): GroupMember {
  return {
    ...(dep.depName ? { depName: dep.depName } : {}),
    ...(dep.updateType ? { updateType: dep.updateType } : {}),
  };
}

function minimumOf(config: Record<string, unknown>): number {
  const raw = config["minimumGroupSize"];
  // Renovate's default: no threshold — one update is enough.
  return isNumber(raw) && raw >= 1 ? raw : 1;
}

function verdictOf(view: Omit<GroupView, "verdict">): string {
  const name = view.groupName ? `"${view.groupName}"` : `\`${view.branchName}\``;
  const updates = plural(view.size, "update");
  if (view.minimumGroupSize <= 1) {
    return `${name} forms from ${updates} — no minimumGroupSize gate.`;
  }
  return view.wouldForm
    ? `${name} meets its minimumGroupSize: ${view.size} of ${view.minimumGroupSize} required updates.`
    : `${name} would WAIT: ${updates} of the ${view.minimumGroupSize} its minimumGroupSize requires.`;
}

const namesOf = (members: readonly GroupMember[]): string =>
  members.map(({ depName, updateType }) => depName ?? updateType ?? "an update").join(", ");

/** The verdict when `minimumReleaseAge` holds some of the updates. */
function pendingVerdict(view: Omit<GroupView, "verdict">, pending: readonly GroupMember[]): string {
  const name = view.groupName ? `"${view.groupName}"` : `\`${view.branchName}\``;
  const { size, minimumGroupSize: gate } = view;
  const held = `${namesOf(pending)} ${pending.length === 1 ? "is" : "are"} pending under minimumReleaseAge`;
  if (view.members.every((member) => pending.includes(member))) {
    return `${name} is PENDING: ${held}, so Renovate does not create the branch yet.`;
  }
  if (!view.wouldForm) {
    return `${name} would WAIT: ${size} of ${gate}; ${held}.`;
  }
  const total = size + pending.length;
  return gate >= total
    ? `${name} meets its minimumGroupSize: ${size} of ${gate} required updates; ${held}.`
    : `${name} would open with ${namesOf(view.members)} only; ${held}. Set minimumGroupSize: ${total} to wait.`;
}

/** Upstream `generateBranchConfig`: pending updates are dropped, unless all are. */
function groupView(branchName: string, all: readonly BranchedUpdate[]): GroupView {
  const pending = all.filter(({ branch }) => branch.pending).map(({ member }) => member);
  const allPending = pending.length === all.length;
  const updates = allPending ? all : all.filter(({ branch }) => !branch.pending);
  const distinct = [...new Set(updates.map(({ config }) => minimumOf(config)))].toSorted(
    (a, b) => a - b,
  );
  const minimumGroupSize = distinct.at(-1) ?? 1;
  const named = updates.find(({ branch }) => branch.groupName !== undefined)?.branch;
  const base = {
    branchName,
    ...(named?.groupName ? { groupName: named.groupName } : {}),
    ...(named?.groupSlug ? { groupSlug: named.groupSlug } : {}),
    members: updates.map(({ member }) => member),
    size: updates.length,
    minimumGroupSize,
    ...(distinct.length > 1 ? { minimumGroupSizeValues: distinct } : {}),
    ...(pending.length > 0 ? { pending } : {}),
    wouldForm: !allPending && updates.length >= minimumGroupSize,
  };
  return {
    ...base,
    verdict: pending.length > 0 ? pendingVerdict(base, pending) : verdictOf(base),
  };
}

/** What keeps an update of this type out of its group's default branch. */
const SPLIT_REASONS: Readonly<Record<string, string | undefined>> = {
  major: "major updates get their own branch (separateMajorMinor)",
  minor: "each minor version gets its own branch (separateMultipleMinor)",
  patch: "patch updates get their own branch (separateMinorPatch)",
  replacement: "groupName is ignored for a replacement",
  lockFileMaintenance: "lock file maintenance never shares the default group branch",
};

function splitReason({ member, config, branch }: BranchedUpdate): string | undefined {
  const { updateType } = member;
  if (updateType === undefined || updateType === "replacement") {
    return SPLIT_REASONS[updateType ?? ""];
  }
  if (updateType === "major" && config["separateMultipleMajor"] === true) {
    return "each major version gets its own branch (separateMultipleMajor)";
  }
  const prefix = updateType === "lockFileMaintenance" ? "lock-file-maintenance" : updateType;
  return branch.groupSlug?.startsWith(`${prefix}-`) ? SPLIT_REASONS[updateType] : undefined;
}

function splitsOf(updates: readonly BranchedUpdate[]): GroupSplit[] {
  const byName = groupBy(
    updates,
    ({ branch }) => branch.groupName ?? branch.ignoredGroupName ?? "",
  );
  return [...byName].flatMap(([groupName, members]) => {
    const branches = [...new Set(members.map(({ branch }) => branch.branchName))];
    if (groupName === "" || branches.length < 2) {
      return [];
    }
    const reasons = [...new Set(members.map(splitReason))].filter((text) => text !== undefined);
    return [
      {
        groupName,
        branches,
        reasons: reasons.length > 0 ? reasons : ["their branch names differ"],
      },
    ];
  });
}

function splitSentence({ groupName, branches, reasons }: GroupSplit): string {
  return (
    `"${groupName}" gives ${branches.length} branches, so ${branches.length} PRs, not one: ` +
    `${branches.map((name) => `\`${name}\``).join(", ")}. ` +
    `Why: ${reasons.join("; ")}.`
  );
}

/** An update whose branch name needs a value the caller left out. */
function missingNotes(updates: readonly BranchedUpdate[]): string[] {
  return updates.flatMap(({ member, branch }) =>
    branch.missing.length === 0
      ? []
      : [
          `${member.depName ?? member.updateType ?? "an update"}: its branch name reads ` +
            `${branch.missing.join(" and ")}, which this update leaves unset` +
            (branch.missing.some((field) => field.startsWith("new")) ? " — set newValue" : "") +
            ". Updates that differ only there are counted as one branch here.",
        ],
  );
}

/** An ungrouped update is held by `minimumGroupSize` like any other branch. */
function ungroupedNotes(members: readonly GroupMember[]): string[] {
  return members.flatMap(({ depName, updateType, minimumGroupSize }) =>
    minimumGroupSize === undefined
      ? []
      : [
          `${depName ?? updateType ?? "an update"}: alone in its branch, but its minimumGroupSize is ` +
            `${minimumGroupSize}, so Renovate would not open it. Keep the rule that sets ` +
            "minimumGroupSize away from updates that do not share a branch.",
        ],
  );
}

function headline(tally: Omit<GroupTally, "verdict">): string {
  const parts = [
    ...(tally.ungrouped.length > 0
      ? [`${plural(tally.ungrouped.length, "update")} ungrouped`]
      : []),
    ...(tally.notRaised.length > 0
      ? [`${plural(tally.notRaised.length, "update")} not raised`]
      : []),
  ];
  const count =
    `${plural(tally.groups.length, "group")} over ${plural(tally.updates, "simulated update")}` +
    (parts.length > 0 ? ` (${parts.join(", ")})` : "") +
    ".";
  return [...tally.splits.map(splitSentence), count].join(" ");
}

/**
 * The tally. Pure over what the simulations already computed: each entry is
 * one update, its branch, and the config its matching rules produced.
 */
export function groupTally(simulated: readonly SimulatedUpdate[]): GroupTally {
  const notRaised: GroupMember[] = [];
  const updates: BranchedUpdate[] = [];
  for (const { dep, sim } of simulated) {
    if (sim.branch) {
      const { finalDependencyConfig: config, branch } = sim;
      updates.push({ member: memberOf(dep), config, branch });
    } else {
      notRaised.push(memberOf(dep));
    }
  }
  const groups: GroupView[] = [];
  const ungrouped: GroupMember[] = [];
  for (const [branchName, members] of groupBy(updates, ({ branch }) => branch.branchName)) {
    const [only] = members;
    if (only && members.length === 1 && only.branch.groupName === undefined) {
      const minimumGroupSize = minimumOf(only.config);
      ungrouped.push({
        ...only.member,
        branchName,
        ...(minimumGroupSize > 1 ? { minimumGroupSize } : {}),
        ...(only.branch.pending ? { pending: true } : {}),
      });
    } else {
      groups.push(groupView(branchName, members));
    }
  }
  const disagreements = groups.filter((group) => group.minimumGroupSizeValues);
  const tally = {
    updates: simulated.length,
    groups,
    splits: splitsOf(updates),
    ungrouped,
    notRaised,
    notes: [
      SCOPE_NOTE,
      BRANCH_NOTE,
      ...(updates.some(({ branch }) => branch.pending) ? [PENDING_NOTE] : []),
      ...missingNotes(updates),
      ...ungroupedNotes(ungrouped),
      ...disagreements.map(
        (group) =>
          `"${group.groupName ?? group.branchName}": its members carry different minimumGroupSize values ` +
          `(${group.minimumGroupSizeValues?.join(", ")}) — the verdict uses the largest.`,
      ),
    ],
  };
  return { verdict: headline(tally), ...tally };
}

/** The slice of a simulation the gap notes read — structural, like
 *  {@link SimulatedUpdate}, so both transports hand in what they hold. */
export interface GapInput {
  dep: DependencyDescriptor;
  sim: Pick<SimulationResult, "missingInputs">;
}

/**
 * A member's input gap, per update, with the unset FIELDS named (replay-04:
 * "a field they read unset" sent the entry persona through a trial-and-error
 * loop that naming `sourceUrl` up front would have skipped). One shared
 * function — the CLI's and the MCP tool's wording used to be two near-copies.
 */
export function inputGaps(simulated: readonly GapInput[], transport: RunTransport): string[] {
  const spell = transport === "cli" ? "`rcd simulate`" : "simulate";
  return simulated.flatMap(({ dep, sim }, index) => {
    const count = sim.missingInputs.rules;
    if (count === 0) {
      return [];
    }
    const name = dep.depName ?? `update ${index + 1}`;
    const fields = [...new Set(sim.missingInputs.groups.map((group) => group.fieldList))];
    const named =
      fields.length > 0 ? `leaves ${fields.slice(0, 3).join(" / ")} unset` : "leaves fields unset";
    return [
      `${name}: ${plural(count, "rule")} could not match because this update ` +
        `${named} — ${spell} that update to see which rules.`,
    ];
  });
}

/**
 * The headline correction for a blind tally: "0 groups" over updates whose
 * descriptors starved the matchers reads as "these updates just don't group",
 * when the honest reading is "the tally could not see". Returned for BOTH
 * transports to put first — the JSON notes array and the pretty headline must
 * make the same claim.
 */
export function blindTallyNote(tally: GroupTally, gapCount: number): string | undefined {
  if (tally.groups.length > 0 || gapCount === 0) {
    return undefined;
  }
  return (
    `No groups formed, but ${plural(gapCount, "update")} left fields unset that rules match ` +
    "on — this tally may be blind, not empty. Fill the named fields and re-run before " +
    "concluding these updates don't group."
  );
}

/** One member row, the same shape whether it grouped or not. */
function memberLine(member: GroupMember): string {
  return (
    `      ${member.depName ?? "(unnamed dependency)"}` +
    (member.updateType ? ` (${member.updateType})` : "") +
    (member.branchName ? ` → ${member.branchName}` : "") +
    (member.pending ? ", pending" : "")
  );
}

/** The tally as pretty output prints it; `gaps` is {@link inputGaps}'s answer,
 *  so a blind tally can correct itself right under the headline instead of in
 *  a footnote nobody reads before concluding "these updates don't group". */
export function groupTallyLines(tally: GroupTally, gaps: readonly string[] = []): string[] {
  const blind = blindTallyNote(tally, gaps.length);
  const lines = [tally.verdict, ...(blind ? ["", `⚠ ${blind}`] : [])];
  for (const group of tally.groups) {
    const shown = group.groupName ? [`    branch ${group.branchName}`] : [];
    const held = (group.pending ?? []).filter((member) => !group.members.includes(member));
    lines.push(
      "",
      `  ${group.verdict}`,
      ...shown,
      ...renderedLines(group.rendered).map((line) => `    ${line}`),
      ...group.members.map(memberLine),
      ...held.map((member) => `${memberLine(member)}, pending`),
    );
  }
  if (tally.ungrouped.length > 0) {
    lines.push(
      "",
      "  Ungrouped — each update gets its own PR:",
      ...tally.ungrouped.map(memberLine),
    );
  }
  if (tally.notRaised.length > 0) {
    lines.push("", "  Not raised — the config turns them off:", ...tally.notRaised.map(memberLine));
  }
  lines.push("", ...tally.notes);
  return lines;
}
