/**
 * The repo walk's view of a run's resolved config: each manager's merged
 * `managerFilePatterns` and `enabled` (the final config carries every manager's
 * defaults, with the user's patterns appended), plus `enabledManagers` and the top-level `enabled`.
 */
import { isBoolean, isPlainObject, isString } from "@renovate-config-debugger/engine/is";
import type { ManagerWalkConfig } from "./use-repo-deps";

type ManagerConfigs = NonNullable<ManagerWalkConfig["managers"]>;

export function managerWalkConfigOf(finalConfig: unknown): ManagerWalkConfig {
  if (!isPlainObject(finalConfig)) {
    return {};
  }
  const managers: Record<string, ManagerConfigs[string]> = {};
  for (const [key, value] of Object.entries(finalConfig)) {
    // Only manager blocks carry `managerFilePatterns` (as `[]` when pattern-less).
    if (isPlainObject(value) && Array.isArray(value.managerFilePatterns)) {
      managers[key] = {
        managerFilePatterns: value.managerFilePatterns.filter(isString),
        ...(isBoolean(value.enabled) ? { enabled: value.enabled } : {}),
      };
    }
  }
  const enabledManagers = Array.isArray(finalConfig.enabledManagers)
    ? finalConfig.enabledManagers.filter(isString)
    : [];
  return {
    managers,
    enabledManagers,
    ...(isBoolean(finalConfig.enabled) ? { enabled: finalConfig.enabled } : {}),
  };
}
