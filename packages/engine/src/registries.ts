import { datasources } from "../data/datasources.generated.json";
import { managers } from "../data/managers.generated.json";

/**
 * Roadmap 047: sorted datasource/manager name lists for the config-builder's
 * dropdowns, read from a generated snapshot of Renovate's own registries
 * (`data/{datasources,managers}.generated.json`) rather than the registries themselves.
 *
 * `renovate/dist/modules/{datasource,manager}/api.js` are eager
 * `Map<name, implementation>` literals — importing either one from a module
 * the browser bundle reaches (as `renovate-adapter.ts` is) drags in every
 * datasource/manager implementation, reintroducing the whole
 * datasource/http/git/exec/AWS dependency subtree that `shims/datasource-index.ts`
 * deliberately stubs out of the browser build. `scripts/generate-data.ts`
 * reads those maps in plain Node instead and snapshots the names and the few facts we need.
 *
 * Note: Renovate also has non-map "custom" managers (regex, jsonata, …)
 * configured under `customManagers` rather than looked up by name in the
 * manager registry — they are intentionally absent from `listManagerNames`.
 */
export function listDatasourceNames(): string[] {
  return Object.keys(datasources);
}

export function listManagerNames(): string[] {
  return Object.keys(managers);
}

/** What a manager can do; a fact that does not apply is absent. */
export interface ManagerData {
  updateDependency?: boolean;
  bumpPackageVersion?: boolean;
  updateLockedDependency?: boolean;
  /** Reads `registryAliases`, though the option's metadata does not list it. */
  unlistedRegistryAliases?: boolean;
  /** Managers whose results for a file are dropped when this one extracts it. */
  supersedes?: string[];
}

export interface DatasourceData {
  defaultVersioning: string;
  /** Its releases carry constraints, which `constraintsFiltering` needs. */
  releaseConstraints?: boolean;
  osvEcosystem?: string;
  githubAlertEcosystem?: string;
}

export const MANAGERS: Readonly<Record<string, ManagerData>> = managers;
export const DATASOURCES: Readonly<Record<string, DatasourceData>> = datasources;

/** The names whose entry has the fact. */
export function namesWith<T extends object>(
  table: Readonly<Record<string, T>>,
  fact: keyof T,
): string[] {
  return Object.keys(table).filter((name) => table[name]?.[fact] !== undefined);
}
