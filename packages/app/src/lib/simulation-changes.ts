import type { SimulationResult } from "@renovate-config-debugger/engine";
import { jsonEqual } from "@renovate-config-debugger/engine/json";

/**
 * Keys the config changed for one dependency — its manager block, its
 * packageRules, its update-type block — vs. the effective config — the verdict ledger's spine, the final section's summary,
 * and the input `buildVerdictSegments` needs to tell "no rule touched
 * `automerge`" from "a rule turned it off".
 *
 * Only keys of the final config count: no merge removes a key, so one that is
 * missing (an update-type block, a manager block) was dropped by Renovate for
 * every update. What such a block merged UP still surfaces, unless it is one of
 * Renovate's own defaults for the manager or datasource.
 *
 * Roadmap 048: hoisted out of `RuleSimulator`'s `useMemo` so `rcd simulate`'s
 * verdict sentence is built from the same list the card renders, rather than
 * from an empty one that silently drops the negative clauses.
 */
export function changedDependencyKeys(
  sim: SimulationResult,
  finalConfig: Record<string, unknown> | undefined,
): string[] {
  if (!finalConfig) {
    return [];
  }
  const base: Record<string, unknown> = { ...finalConfig };
  for (const layer of sim.layers) {
    for (const entry of layer.merged) {
      if (!layer.authored.includes(entry.key)) {
        base[entry.key] = entry.after;
      }
    }
  }
  return Object.keys(sim.finalDependencyConfig)
    .filter((key) => !jsonEqual(base[key], sim.finalDependencyConfig[key]))
    .toSorted();
}
