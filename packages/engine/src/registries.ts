import { names as datasourceNames } from "../data/datasources.generated.json";
import { names as managerNames } from "../data/managers.generated.json";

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
 * reads those maps in plain Node instead and snapshots just the key sets.
 *
 * Note: Renovate also has non-map "custom" managers (regex, jsonata, …)
 * configured under `customManagers` rather than looked up by name in the
 * manager registry — they are intentionally absent from `listManagerNames`.
 */
export function listDatasourceNames(): string[] {
  return [...datasourceNames];
}

export function listManagerNames(): string[] {
  return [...managerNames];
}
