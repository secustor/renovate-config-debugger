import { expect, test } from "vitest";
import { compareVersions, inRange, plainVersion } from "./version-range";

test("reads the version out of a tag, and refuses a partial one", () => {
  expect(plainVersion("v44.186.3")).toBe("44.186.3");
  expect(plainVersion("44.186.3-full")).toBe("44.186.3");
  expect(plainVersion("44.186")).toBeUndefined();
  expect(plainVersion("latest")).toBeUndefined();
});

test("compares numerically", () => {
  expect(["44.10.0", "44.9.1", "43.200.0"].toSorted(compareVersions)).toEqual([
    "43.200.0",
    "44.9.1",
    "44.10.0",
  ]);
});

test("a name can disappear and return", () => {
  const range = "<43.5.0 || >=44.0.0 <44.2.0 || >=45.1.0";
  const versions = ["43.4.9", "43.5.0", "44.0.0", "44.2.0", "45.1.0"];
  expect(versions.filter((version) => inRange(version, range))).toEqual([
    "43.4.9",
    "44.0.0",
    "45.1.0",
  ]);
});
