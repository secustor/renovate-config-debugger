/** The version check against Renovate's own lookup, with a stubbed registry. */
import datasources from "renovate/dist/modules/datasource/api.js";
import { fetchUpdates } from "renovate/dist/workers/repository/process/fetch.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkVersions, type VersionCheck } from "../src/check-versions";
import { DATASOURCE_VERSIONING } from "../src/datasource-versioning.generated";
import { errorMessage } from "../src/errors";
import { lookupConfig, summarize, VERSION_CASES, type VersionCase } from "./check-versions-cases";

interface Update {
  updateType?: string;
  newValue?: string | null;
  isLockfileUpdate?: boolean;
}

async function upstreamUpdates(testCase: VersionCase): Promise<Update[]> {
  const { dep, candidates, inUse } = testCase;
  const datasource = datasources.get(dep.datasource ?? "");
  if (!datasource) {
    throw new Error(`no datasource ${dep.datasource}`);
  }
  const versions = new Set([...candidates, ...(inUse === undefined ? [] : [inUse])]);
  const { sourceUrl, manager = "", ...fields } = dep;
  vi.spyOn(datasource, "getReleases").mockResolvedValue({
    releases: [...versions].map((version) => ({ version })),
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
  });
  // Maven would fetch the POM of the release it picked.
  if (datasource.postprocessRelease) {
    vi.spyOn(datasource, "postprocessRelease").mockImplementation((_config, release) =>
      Promise.resolve(release),
    );
  }
  const updates: Update[] = [];
  const extracted = { packageName: dep.depName, ...fields, updates };
  const file = { packageFile: "file", deps: [extracted] };
  await fetchUpdates(lookupConfig(testCase), { [manager]: [file] });
  // Renovate puts the result into the dependency it was given.
  return file.deps[0]?.updates ?? [];
}

function ourUpdates({ candidates, pin }: VersionCheck): Update[] {
  const updates = new Map<string, Update>(
    candidates
      .filter(({ outcome }) => outcome === "update")
      .map((candidate) => [candidate.version, candidate]),
  );
  if (pin !== undefined) {
    updates.set("pin", { updateType: "pin", newValue: pin });
  }
  return [...updates.values()];
}

function comparable(updates: readonly Update[]): string[] {
  return updates
    .map(
      ({ updateType, newValue, isLockfileUpdate }) =>
        `${updateType} ${newValue}${isLockfileUpdate ? " (lock file)" : ""}`,
    )
    .toSorted();
}

describe("checkVersions (golden)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(VERSION_CASES)("$name", async (testCase) => {
    const { dep, candidates, expected } = testCase;
    const check = await checkVersions({ config: lookupConfig(testCase), dep, candidates });
    expect(summarize(check)).toEqual(expected);
    const ours = check.stopped === undefined ? comparable(ourUpdates(check)) : "config-validation";
    const upstream = await upstreamUpdates(testCase).then(comparable, errorMessage);
    expect(ours).toEqual(upstream);
  });

  it("knows every datasource's default versioning", () => {
    const upstream = [...datasources].flatMap(([name, { defaultVersioning }]) =>
      defaultVersioning ? [[name, defaultVersioning]] : [],
    );
    expect(DATASOURCE_VERSIONING).toEqual(Object.fromEntries(upstream));
  });
});
