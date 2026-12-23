import { checkVersions, type VersionCheck } from "@renovate-config-debugger/engine/check-versions";
import { isTruthy } from "@renovate-config-debugger/engine/is";
import { CliError } from "../io";
import { requireFinalConfig, type SimulationQuestion } from "./simulate";

/** "Why is there no update to this version, and what would be written?" — behind
 *  `rcd versions` and the MCP server's `check_versions`. */
export function askVersions(
  question: SimulationQuestion & { candidates: readonly string[] },
): Promise<VersionCheck> {
  const config = requireFinalConfig(question.finalConfig, question.transport);
  const candidates = question.candidates.map((version) => version.trim()).filter(isTruthy);
  if (candidates.length === 0) {
    throw new CliError("no candidate version was given");
  }
  return checkVersions({ config, dep: question.dep, candidates }, question.signal);
}
