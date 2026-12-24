import { renovateVersion } from "@renovate-config-debugger/engine";
import type { PackageRef } from "./renovate-source";

/**
 * The engine's `data/*` files that only the CLI reads, generated from the pinned Renovate and
 * loaded only when a question needs one. `generate:registries` in the engine writes them all.
 */

interface OptionDocsFile {
  renovateVersion: string;
  /** Keyed by heading: `automerge`, or `packageRules.matchDepNames` for a nested option. */
  sections: Readonly<Record<string, string>>;
}

/** See `packages/engine/scripts/datasource-facts.ts` for where each fact comes from. */
export interface DatasourceFacts {
  releaseTimestamps: "yes" | "no" | "depends";
  releaseTimestampsNote?: string;
  /** Whether a lookup returns the source repository: per package, or per release. */
  sourceUrl: "none" | "package" | "release" | "depends";
  sourceUrlNote?: string;
  /** `null`: none built in, so the manager or `registryUrls` must name one, or none is used. */
  defaultRegistryUrls: string[] | null;
  registryNote?: string;
  /** Whether `registryUrls` has an effect. */
  customRegistryUrls: boolean;
  registryStrategy: string;
  defaultVersioning: string;
  digests: boolean;
  /** `null`: `osvVulnerabilityAlerts` cannot raise an alert for this datasource. */
  osvEcosystem: string | null;
  /** The GitHub (Dependabot) alert ecosystem Renovate maps to this datasource. */
  githubAlertEcosystem: string | null;
}

interface DatasourceFactsFile {
  renovateVersion: string;
  datasources: Readonly<Record<string, DatasourceFacts>>;
}

export type AvailabilityKind =
  | "options"
  | "values"
  | "presets"
  | "managers"
  | "datasources"
  | "versionings";

/**
 * The names that came or went since `firstVersion`, with the versions that have them; see
 * `scripts/generate-version-availability.ts`. A value is spelled `option=value`.
 */
export interface VersionAvailabilityFile extends Readonly<
  Record<AvailabilityKind, Readonly<Record<string, string>>>
> {
  renovateVersion: string;
  firstVersion: string;
}

export type Loaded<T> = { ok: true; data: T } | { ok: false; problem: string };

/** Only a checkout can lack a file or hold another version's: the build checks both. */
export async function loadGenerated<T extends { renovateVersion: string }>(
  what: string,
  load: () => Promise<T>,
): Promise<Loaded<T>> {
  let found = "is missing or unreadable";
  try {
    const data = await load();
    if (data.renovateVersion === renovateVersion) {
      return { ok: true, data };
    }
    found = `is for Renovate ${data.renovateVersion}, not the pinned ${renovateVersion}`;
  } catch {
    // Reported below: the caller still answers without this data.
  }
  return {
    ok: false,
    problem:
      `Renovate's ${what} not available: the generated file in packages/engine/src/data ${found}. ` +
      "Run `pnpm --filter @renovate-config-debugger/engine generate:registries`.",
  };
}

export function loadOptionDocs(): Promise<Loaded<OptionDocsFile>> {
  return loadGenerated(
    "documentation text is",
    async (): Promise<OptionDocsFile> =>
      (await import("@renovate-config-debugger/engine/data/option-docs")).default,
  );
}

export function loadDatasourceFacts(): Promise<Loaded<DatasourceFactsFile>> {
  return loadGenerated("datasource facts are", async () => {
    const file = await import("@renovate-config-debugger/engine/data/datasource-facts");
    // JSON types every string field as `string`; the generator writes the narrower values.
    return file.default as DatasourceFactsFile;
  });
}

export function loadVersionAvailability(): Promise<Loaded<VersionAvailabilityFile>> {
  return loadGenerated(
    "version availability table is",
    async (): Promise<VersionAvailabilityFile> =>
      (await import("@renovate-config-debugger/engine/data/version-availability")).default,
  );
}

export function loadPackageRef(): Promise<Loaded<PackageRef>> {
  return loadGenerated(
    "package hash is",
    async (): Promise<PackageRef> =>
      (await import("@renovate-config-debugger/engine/data/renovate-package")).default,
  );
}
