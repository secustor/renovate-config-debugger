/**
 * Shared helpers for the engine test suite — used by the suites in this
 * directory AND by the colocated `src/**\/*.test.ts` ones, which is why it is
 * still here rather than beside a source module: `oracleUpdate` deep-imports
 * `renovate/dist`, and the lint fence confines that to two files under `src/`.
 */
import { applyDatasourceDefaultConfig, getManagerConfig } from "renovate/dist/config/index.js";
import { mergeChildConfig } from "renovate/dist/config/utils.js";
import { applyPackageRules } from "renovate/dist/util/package-rules/index.js";
import type { DependencyDescriptor, ExtractOutcome } from "../src/index";
import { UPDATE_TYPE_KEYS } from "../src/index";
import { DATASOURCE_DEFAULT_VERSIONINGS } from "../src/registry-names.generated";

/**
 * Roadmap 041: `typescript/no-non-null-assertion` is an error everywhere, so
 * the conventional test `!` is gone. `must` does the same narrowing but fails
 * with a sentence naming what was missing, instead of an unlabelled
 * "Cannot read properties of undefined" TypeError several lines later.
 */
export function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what}, got ${value === null ? "null" : "undefined"}`);
  }
  return value;
}

/**
 * The same narrowing for an extraction: both twins ask for `outcome.file`
 * immediately, and a failure should name the reason rather than fail on the
 * next property read. Six copies of the same three-line guard used to.
 */
export function mustExtract(outcome: ExtractOutcome): Extract<ExtractOutcome, { ok: true }> {
  if (!outcome.ok) {
    throw new Error(`expected extraction to succeed: ${outcome.message}`);
  }
  return outcome;
}

/** Runs `fn` with fetch rejecting, so a preset that resolves to nothing fails
 *  for a reason the test owns rather than whatever api.github.com answers. */
export async function withoutNetwork<T>(fn: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new TypeError("network disabled in tests"));
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

/** The dependency both simulate twins run their oracle parity against: an npm
 *  patch update, every descriptor field set. */
export const npmDep: DependencyDescriptor = {
  manager: "npm",
  datasource: "npm",
  packageName: "lodash",
  depType: "dependencies",
  packageFile: "package.json",
  currentValue: "4.17.20",
  newValue: "4.17.21",
  updateType: "patch",
  versioning: "semver",
};

/** The input of the first `applyPackageRules`, the way upstream's
 *  `flattenUpdates` builds it: the manager's config, the dependency's fields with
 *  `is<UpdateType>` set, `force`, the datasource's defaults. */
export function oracleInput(
  config: Record<string, unknown>,
  dep: DependencyDescriptor,
): Record<string, unknown> {
  const { updateType, datasource, packageFile } = dep;
  const directories = packageFile?.split("/").slice(0, -1);
  const managerConfig = dep.manager ? getManagerConfig(config, dep.manager) : config;
  const input = mergeChildConfig(managerConfig, {
    ...(directories
      ? { parentDir: directories.at(-1) ?? "", packageFileDir: directories.join("/") }
      : {}),
    ...dep,
    depName: dep.depName ?? dep.packageName,
    ...(updateType ? { [`is${updateType[0]?.toUpperCase()}${updateType.slice(1)}`]: true } : {}),
  }) as Record<string, unknown>;
  if (updateType === "lockFileMaintenance") {
    return input;
  }
  // The lookup writes this one onto the dependency; `flattenUpdates` expects it there.
  const versioning = input.versioning ?? DATASOURCE_DEFAULT_VERSIONINGS[datasource ?? ""];
  return applyDatasourceDefaultConfig({ ...input, ...(versioning ? { versioning } : {}) });
}

/** Merges `config[updateType]` up with Renovate's own merge. */
function oracleMergeBlock(raw: Record<string, unknown>): Record<string, unknown> {
  const { updateType } = raw;
  const block = typeof updateType === "string" ? raw[updateType] : undefined;
  return mergeChildConfig(raw, block as Record<string, unknown>) as Record<string, unknown>;
}

/** `UPDATE_TYPE_KEYS` comes from the engine so the list is not restated here;
 *  `flattenUpdates` itself is the reference in `flatten-updates.node.test.ts`. */
function oracleDropBlocks(raw: Record<string, unknown>): Record<string, unknown> {
  const out = { ...raw };
  for (const key of UPDATE_TYPE_KEYS) {
    delete out[key];
  }
  return out;
}

/**
 * What Renovate's `flattenUpdates` computes for one update, from its own
 * `applyPackageRules` and `mergeChildConfig`: rules, block, rules — and block,
 * rules, block, rules for lock file maintenance. This is the oracle for
 * `rawFinalConfig`. Resolved untouched in the golden project and through the
 * shim plugin in the shimmed one.
 */
export async function oracleUpdate(
  config: Record<string, unknown>,
  dep: DependencyDescriptor,
): Promise<Record<string, unknown>> {
  const input = oracleInput(config, dep);
  return withManagerScope(await oraclePasses(input, dep), input);
}

/** Upstream `applyManagerScopedOptions`. */
function withManagerScope(
  update: Record<string, unknown>,
  { minimumReleaseAgePackageManager, minimumReleaseAgePackageManagerSync }: Record<string, unknown>,
): Record<string, unknown> {
  return { ...update, minimumReleaseAgePackageManager, minimumReleaseAgePackageManagerSync };
}

async function oraclePasses(
  input: Record<string, unknown>,
  dep: DependencyDescriptor,
): Promise<Record<string, unknown>> {
  if (dep.updateType === "lockFileMaintenance") {
    const first = await applyPackageRules({ ...oracleMergeBlock(input) });
    return oracleDropBlocks(await applyPackageRules(oracleMergeBlock(first)));
  }
  const first = await applyPackageRules(input);
  return applyPackageRules(oracleDropBlocks(oracleMergeBlock(first)));
}
