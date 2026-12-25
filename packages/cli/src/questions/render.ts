import type { DependencyDescriptor, SimulationResult } from "@renovate-config-debugger/engine";
import {
  renderBranch,
  type RenderOutcome,
  type ReplacementOutcome,
} from "@renovate-config-debugger/engine/render-branch";

/** "What will the commit and the PR be called?" — behind `rcd simulate`/`group` and
 *  the MCP server's `simulate`/`simulate_group`. */

/** One simulated update, with the replacement its options configure. */
export interface SimulatedUpdate extends SimulationResult {
  replacement?: ReplacementOutcome;
}

/** Undefined when Renovate raises none of the updates. */
export function askRendered(
  finalConfig: Record<string, unknown> | undefined,
  updates: readonly Pick<
    SimulationResult,
    "rawFinalConfig" | "branch" | "effectiveRangeStrategy"
  >[],
  signal?: AbortSignal,
): Promise<RenderOutcome | undefined> {
  const raised = updates.filter(({ branch }) => branch !== undefined);
  return finalConfig === undefined || raised.length === 0
    ? Promise.resolve(undefined)
    : renderBranch({ config: finalConfig, updates: raised }, signal);
}

/** The replacement update with the name and value its options give it. */
export function withReplacement(
  dep: DependencyDescriptor,
  replacement: ReplacementOutcome | undefined,
): DependencyDescriptor {
  return dep.updateType === "replacement" && replacement && "newName" in replacement
    ? { ...dep, ...replacement }
    : dep;
}
