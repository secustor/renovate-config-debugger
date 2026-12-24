import type { RuleAttribution, SimulationResult } from "@renovate-config-debugger/engine";
import { updateTypeBlocks } from "@renovate-config-debugger/engine/data/options";
import { isNonEmptyString, isPlainObject, isString } from "@renovate-config-debugger/engine/is";
import { jsonText } from "@renovate-config-debugger/engine/json";
import { pluralWord } from "./format";
import { ruleOriginLayer } from "./rule-filters";
import { isFailingClause } from "./rule-verdict";

/** A config value in a plain-language sentence: `[a, b]`, `"x"`, `42`. */
function plainValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((v) => (isString(v) ? v : jsonText(v))).join(", ")}]`;
  }
  if (isString(value)) {
    return value;
  }
  return jsonText(value);
}

/** Oxford-comma join for the verdict sentence's clause lists. */
function joinClauses(items: string[]): string {
  if (items.length <= 1) {
    return items.join("");
  }
  if (items.length === 2) {
    return `${items[0]} and ${items[1]}`;
  }
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
}

/** Renovate's default `schedule` value — "unrestricted", not a real limit
 *  (upstream `config/options/index.ts`: `default: ['at any time']`). It
 *  survives onto `finalDependencyConfig` whenever no rule set a real
 *  schedule, so treating it as one of the update's clauses would quote a
 *  no-op as if it were a restriction. */
function isNoopSchedule(schedule: unknown[]): boolean {
  return schedule.length === 1 && schedule[0] === "at any time";
}

/**
 * Roadmap 013/022: which matched rule turned `automerge: true` on inside a
 * given update-type block (e.g. `minor`), and — only when it's unambiguous —
 * the preset that rule came from, for the verdict sentence's "from
 * `:automergeMinor`" attribution. Best-effort from data the simulator and
 * `computeRuleProvenance` already compute; no new provenance tracking.
 *
 * The preset named is the ORIGINATING body, via `ruleOriginLayer`
 * (rule-filters.ts) — not the direct extend the rule arrived through.
 */
function automergeScopeSource(
  sim: SimulationResult,
  updateType: string,
  ruleAttribution: RuleAttribution[] | null | undefined,
): string | undefined {
  const rule = sim.rules.find(
    (r) =>
      r.verdict === "matched" &&
      r.merged?.some(
        (m) => m.key === updateType && isPlainObject(m.after) && m.after.automerge === true,
      ),
  );
  if (!rule) {
    return undefined;
  }
  const attribution = ruleAttribution?.find((a) => a.index === rule.index);
  const origin = attribution ? ruleOriginLayer(attribution) : undefined;
  return origin?.kind === "preset" ? origin.name : undefined;
}

/** Keys the sentence never names: prose, bookkeeping, or a consequence of
 *  another key it does name. */
const UNNAMED_KEYS: ReadonlySet<string> = new Set([
  ...updateTypeBlocks,
  "description",
  "groupSlug",
  "skipReason",
  "skipStage",
]);

/** The fields an `override*` option rewrites; the new name is the point. */
const IDENTITY_KEYS: ReadonlySet<string> = new Set(["depName", "packageName", "datasource"]);

/** How many further keys are named before the sentence starts counting. */
const NAMED_KEY_LIMIT = 5;

/**
 * What the config set for this update beyond the options the sentence has a
 * clause for. A key only one of Renovate's own default blocks changed is left out.
 */
function otherSettings(
  sim: SimulationResult,
  changed: ReadonlySet<string>,
  covered: ReadonlySet<string>,
): { subject: string; verb: string; list: string } | undefined {
  const { updateType, authoredBlocks } = sim.flattened;
  const authored = updateType !== undefined && authoredBlocks.includes(updateType);
  const manager = sim.layers.find((layer) => layer.source === "manager");
  const steps = [
    {
      kind: "manager" as const,
      merged: manager?.merged.filter(({ key }) => manager.authored.includes(key)) ?? [],
    },
    ...sim.mergeSteps.filter((step) => step.kind === "rule" || authored),
  ];
  // The rule Renovate builds from a vulnerability alert is not the user's.
  const alert = sim.rules.find((rule) => rule.synthetic)?.merged ?? [];
  const alertKeys = new Set(alert.map(({ key }) => key));
  const before = new Map<string, unknown>();
  const kinds = new Set<string>();
  for (const step of steps) {
    for (const entry of step.merged) {
      if (
        !changed.has(entry.key) ||
        covered.has(entry.key) ||
        alertKeys.has(entry.key) ||
        UNNAMED_KEYS.has(entry.key)
      ) {
        continue;
      }
      kinds.add(step.kind);
      if (!before.has(entry.key)) {
        before.set(entry.key, entry.before);
      }
    }
  }
  if (before.size === 0) {
    return undefined;
  }
  const names = [...before].map(([key, value]) =>
    IDENTITY_KEYS.has(key) && value !== undefined
      ? `${key}: ${plainValue(value)} → ${plainValue(sim.finalDependencyConfig[key])}`
      : key,
  );
  const more = names.length - NAMED_KEY_LIMIT;
  const byRule = kinds.has("rule");
  const block = kinds.has("manager") ? manager?.name : updateType;
  const mixed = kinds.has("manager") && kinds.size > 1;
  return {
    subject: mixed ? "Your config" : byRule ? "Your matched rules" : `Your \`${block}\` block`,
    verb: byRule && !mixed ? "set" : "sets",
    list: names.slice(0, NAMED_KEY_LIMIT).join(", ") + (more > 0 ? ` and ${more} more` : ""),
  };
}

/**
 * The plain-language outcome sentence (roadmap 012). Covers the high-signal
 * options — enabled/skipReason, automerge (with update-type scoping and,
 * when known, its source preset), labels, grouping, schedule — splitting
 * them into what the update WOULD and would NOT get, e.g. "This major update
 * WOULD get labels [deploy_pr] and get auto-approval, but would NOT automerge
 * (your config enables automerge only for minor/patch updates — from
 * `:automergeMinor`)". Roadmap 022: no-op clauses (an empty label list, the
 * default unrestricted schedule) are left out entirely rather than quoted as
 * if they meant something, so the sentence stays quotable verbatim. Replay-02
 * N4: every positive is a verb phrase so the shared "would" distributes over
 * any ordering, and the automerge parenthetical attributes the scoping to
 * THIS config — `automerge` is a perfectly valid top-level option, and "is
 * scoped to" taught a false general rule when quoted.
 *
 * Any other option the config set is named in a closing sentence, so "no special
 * handling" is only said when nothing was set.
 *
 * Roadmap 046: returned as SEGMENTS rather than one string, so the verdict
 * card can set the modal verbs — the single most information-bearing words the
 * simulator produces — as badges, while `verdictText` below keeps the plain
 * sentence for aria/exports.
 */
export type VerdictSegment = string | { modal: "would" | "would not" };

export function buildVerdictSegments(
  sim: SimulationResult,
  updateType: string | undefined,
  changedKeys: string[],
  ruleAttribution: RuleAttribution[] | null | undefined,
): VerdictSegment[] {
  const c = sim.finalDependencyConfig;
  const security = c.isVulnerabilityAlert === true ? "security " : "";
  const subject = `This ${security}${updateType ? `${updateType} ` : ""}update`;
  const changed = new Set(changedKeys);
  const positives: string[] = [];
  const negatives: string[] = [];
  const covered = new Set<string>();

  // Strongest signal first: will the PR even be raised?
  const skipReason = isString(c.skipReason) ? c.skipReason : undefined;
  const raised = c.enabled !== false && skipReason === undefined;
  if (!raised) {
    negatives.push(
      skipReason ? `be raised at all (skipReason: ${skipReason})` : "be raised (disabled)",
    );
  }

  const clauses = () => positives.length + negatives.length;
  const beforeAutomerge = clauses();
  // automerge, aware of update-type scoping (the flattened blocks).
  const scopedAutomerge = Object.entries(sim.flattened.blocks)
    .filter(([, block]) => block?.automerge === true)
    .map(([type]) => type);
  if (c.automerge === true) {
    positives.push("automerge");
  } else if (updateType !== undefined && scopedAutomerge.includes(updateType)) {
    // Renovate evaluates the rules again after it merges the block.
    negatives.push(
      `automerge (your \`${updateType}\` block enables it, but a matching rule turns it off again)`,
    );
  } else if (scopedAutomerge.length > 0) {
    const sources = scopedAutomerge.map((type) => automergeScopeSource(sim, type, ruleAttribution));
    // Only cite a source when every scoped type traces to the SAME preset —
    // a mixed or unknown provenance is left uncredited rather than guessed.
    const source = sources.every((s) => s !== undefined && s === sources[0])
      ? sources[0]
      : undefined;
    negatives.push(
      `automerge (your config enables automerge only for ${scopedAutomerge.join("/")} updates${source ? ` — from \`${source}\`` : ""})`,
    );
  } else if (c.automerge === false && changed.has("automerge")) {
    negatives.push("automerge");
  }

  if (clauses() > beforeAutomerge) {
    covered.add("automerge");
  }

  if (Array.isArray(c.labels) && c.labels.length > 0) {
    covered.add("labels");
    positives.push(`get labels ${plainValue(c.labels)}`);
  }
  if (Array.isArray(c.addLabels) && c.addLabels.length > 0) {
    covered.add("addLabels");
    positives.push(`add labels ${plainValue(c.addLabels)}`);
  }
  if (c.autoApprove === true) {
    covered.add("autoApprove");
    positives.push("get auto-approval");
  }
  if (isNonEmptyString(c.groupName) && sim.flattened.updateType === "replacement") {
    covered.add("groupName");
    negatives.push(`be grouped as "${c.groupName}" (Renovate ignores groupName for a replacement)`);
  } else if (isNonEmptyString(c.groupName)) {
    covered.add("groupName");
    positives.push(`be grouped as "${c.groupName}"`);
  }
  if (Array.isArray(c.schedule) && c.schedule.length > 0 && !isNoopSchedule(c.schedule)) {
    covered.add("schedule");
    positives.push(`only run on schedule ${plainValue(c.schedule)}`);
  }

  // What else was set says nothing about an update that is never raised.
  const others = raised ? otherSettings(sim, changed, covered) : undefined;
  if (clauses() === 0 && others) {
    return [
      `${others.subject} ${others.verb} ${others.list} for this ${updateType ? `${updateType} ` : ""}update.`,
    ];
  }
  if (clauses() === 0) {
    return [`${subject} gets no special handling from your matched rules — the defaults apply.`];
  }
  const segments: VerdictSegment[] = [`${subject} `];
  if (positives.length > 0) {
    segments.push({ modal: "would" }, ` ${joinClauses(positives)}`);
  }
  if (negatives.length > 0) {
    if (positives.length > 0) {
      segments.push(", but ");
    }
    segments.push({ modal: "would not" }, ` ${joinClauses(negatives)}`);
  }
  segments.push(".");
  if (others) {
    segments.push(` ${others.subject} also ${others.verb} ${others.list}.`);
  }
  return segments;
}

/**
 * The segments as the card renders them — modals upper-cased, which is the
 * emphasis the sentence was written around. The one text for the transcript,
 * aria and the CLI, so a screenshot and `rcd simulate` never disagree.
 */
export function verdictText(segments: VerdictSegment[]): string {
  return segments.map((s) => (isString(s) ? s : s.modal.toUpperCase())).join("");
}

/**
 * Replay-02 R3: the verdict card's honesty caveat. A rule from the user's own
 * config that reached "no match" SOLELY through fail-closed `no-input` clauses
 * lost to an empty simulator field, not to the user's data — without saying
 * so, the card manufactures a confident-looking "no match" that may not
 * reflect a real Renovate run. Field-agnostic by construction: it names
 * whatever `readFields` the deciding clauses consulted. Scoped to repo-config
 * rules (via `ruleAttribution`) because preset rules failing on unset
 * side-channel fields is the norm on every run, not a signal.
 */
export function buildNoInputCaveat(
  sim: SimulationResult,
  ruleAttribution: RuleAttribution[] | null | undefined,
): string | undefined {
  if (!ruleAttribution) {
    return undefined;
  }
  const repoRules = new Set(
    ruleAttribution.filter((a) => a.layer.kind === "repo").map((a) => a.index),
  );
  const fields = new Set<string>();
  let count = 0;
  for (const rule of sim.rules) {
    if (rule.verdict !== "no-match" || !repoRules.has(rule.index)) {
      continue;
    }
    const failing = rule.clauses.filter(isFailingClause);
    if (failing.length === 0 || !failing.every((c) => c.state === "no-input")) {
      continue;
    }
    count++;
    for (const clause of failing) {
      for (const field of clause.readFields) {
        fields.add(field);
      }
    }
  }
  if (count === 0) {
    return undefined;
  }
  const named = [...fields].join(", ");
  return `${count} of your ${pluralWord(count, "rule")} failed only because a field was left unset in this simulation (${named}) — this result may not reflect a real Renovate run.`;
}
