import { expect, test } from "vitest";
import { type AvailabilityRanges, recordVersion } from "./availability-ranges";
import type { Names } from "./renovate-names";

function names(options: string[], values: string[] = []): Names {
  const none = new Set<string>();
  return {
    options: new Set(options),
    values: new Set(values),
    presets: none,
    managers: none,
    datasources: none,
    versionings: none,
  };
}

test("stores ranges, only for what changed", () => {
  const ranges: AvailabilityRanges = {
    options: {},
    values: {},
    presets: {},
    managers: {},
    datasources: {},
    versionings: {},
  };
  const history = [
    names(["always", "returns"], ["always=a"]),
    names(["always", "new"], ["always=a", "always=b", "new=x"]),
    names(["always", "new", "returns"], ["always=a", "new=x"]),
  ];
  for (const [index, after] of history.entries()) {
    recordVersion(ranges, history[index - 1] ?? after, after, `1.${index}.0`);
  }
  expect(ranges.options).toEqual({ returns: "<1.1.0 || >=1.2.0", new: ">=1.1.0" });
  expect(ranges.values).toEqual({ "always=b": ">=1.1.0 <1.2.0" });
});
