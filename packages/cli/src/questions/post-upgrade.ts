import { isPlainObject, isString } from "@renovate-config-debugger/engine/is";

/**
 * "Would Renovate run these `postUpgradeTasks` commands?" — behind `run_config` and the CLI's
 * run commands. Renovate tests each `allowedCommands` entry as raw regex source
 * (workers/repository/update/branch/execute-post-upgrade-commands.js).
 */

/** Every `postUpgradeTasks.commands` string, wherever in the config it sits. */
function commandsIn(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(commandsIn);
  }
  if (!isPlainObject(value)) {
    return [];
  }
  return Object.entries(value).flatMap(([key, child]) => {
    if (key !== "postUpgradeTasks") {
      return commandsIn(child);
    }
    const commands = isPlainObject(child) ? child.commands : undefined;
    return Array.isArray(commands) ? commands.filter(isString) : [];
  });
}

function matches(pattern: string, command: string): boolean {
  try {
    return new RegExp(pattern).test(command);
  } catch {
    return false;
  }
}

/** Templated commands are skipped: what they compile to is unknown until an update runs. */
export function postUpgradeNotes(
  finalConfig: Record<string, unknown> | undefined,
  globalConfig: Record<string, unknown> | undefined,
): string[] {
  if (!finalConfig || !globalConfig) {
    return [];
  }
  const { allowedCommands } = globalConfig;
  const patterns = Array.isArray(allowedCommands) ? allowedCommands.filter(isString) : [];
  const refused = [...new Set(commandsIn(finalConfig))].filter(
    (command) =>
      command !== "" &&
      !command.includes("{{") &&
      !patterns.some((pattern) => matches(pattern, command)),
  );
  const slashed = patterns.filter((pattern) => /^!?\/.*\/i?$/.test(pattern));
  const hint =
    slashed.length > 0
      ? ` Remove the slashes from ${slashed.map((p) => `\`${p}\``).join(", ")}: entries are raw ` +
        "regex source, so a `/` is matched literally."
      : "";
  return refused.map(
    (command) =>
      `warning: postUpgradeTasks command \`${command}\` matches no allowedCommands entry in ` +
      `globalConfig, so Renovate will not run it.${hint}`,
  );
}
