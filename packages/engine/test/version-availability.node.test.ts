import { getOptions } from "renovate/dist/config/options/index.js";
import { groups } from "renovate/dist/config/presets/internal/index.js";
import { expect, test } from "vitest";
import table from "../../cli/src/data/version-availability.generated.json";
import { inRange } from "../../cli/src/version-range";
import { DATASOURCE_NAMES, MANAGER_NAMES } from "../src/registry-names.generated";
import { renovateVersion } from "../src/version";

// On a failure run `generate:registries`; the Renovate bump PR normally does.
test("the version table ends at the pinned Renovate and agrees with it", () => {
  expect(table.renovateVersion).toBe(renovateVersion);
  const actual = {
    options: new Set(getOptions().map((option) => option.name)),
    presets: new Set(
      Object.entries(groups).flatMap(([group, presets]) =>
        Object.keys(presets).map((name) => `${group === "default" ? "" : group}:${name}`),
      ),
    ),
    managers: new Set(MANAGER_NAMES),
    datasources: new Set(DATASOURCE_NAMES),
  };
  for (const kind of ["options", "presets", "managers", "datasources"] as const) {
    const entries = Object.entries(table[kind]);
    const present = entries.filter(([, range]) => inRange(renovateVersion, range));
    const known = entries.filter(([name]) => actual[kind].has(name));
    expect(present, kind).toEqual(known);
  }
});

test("known changes are in the table", () => {
  const guavaVariants = table.presets["workarounds:guavaVariants"];
  expect(inRange("44.186.3", guavaVariants)).toBe(false);
  expect(inRange("45.0.0", guavaVariants)).toBe(true);
  expect(table.options.urlReplacements).toBe(">=45.43.0");
});
