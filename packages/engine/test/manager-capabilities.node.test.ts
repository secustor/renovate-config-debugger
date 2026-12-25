/** Fails when a Renovate update adds or removes a manager function that the
 *  hand-kept tables name. */
import { allManagersList, get, getRangeStrategy } from "renovate/dist/modules/manager/index.js";
import { describe, expect, it } from "vitest";
import {
  BUMP_VERSION_MANAGERS,
  UPDATE_DEPENDENCY_MANAGERS,
  UPDATE_LOCKED_DEPENDENCY_MANAGERS,
} from "../src/manager-capabilities";
import { managerRangeStrategies } from "../src/renovate-adapter";
import { effectiveRangeStrategy } from "../src/simulate-effects";

it.each([
  ["updateDependency", UPDATE_DEPENDENCY_MANAGERS],
  ["bumpPackageVersion", BUMP_VERSION_MANAGERS],
  ["updateLockedDependency", UPDATE_LOCKED_DEPENDENCY_MANAGERS],
  ["getRangeStrategy", Object.keys(managerRangeStrategies)],
])("%s: the table names the managers that implement it", (name, table) => {
  const implementing = allManagersList.filter((manager) => get(manager, name));
  expect([...table].toSorted()).toEqual(implementing.toSorted());
});

describe("effectiveRangeStrategy (oracle parity)", () => {
  const deps = [
    { currentValue: "^1.0.0", depType: "dependencies" },
    { currentValue: "^1.0.0 || ^2.0.0", depType: "dependencies" },
    { currentValue: "^1.0.0", depType: "peerDependencies" },
    { currentValue: ">=1, <2" },
    {},
  ];

  it.each(["auto", "bump", "replace", "in-range-only"])("%s", (rangeStrategy) => {
    for (const manager of allManagersList) {
      for (const dep of deps) {
        const ours = effectiveRangeStrategy({ rangeStrategy }, { manager, ...dep }, []);
        const theirs = getRangeStrategy({ rangeStrategy, manager, ...dep });
        expect([manager, dep, ours?.effective ?? null]).toEqual([manager, dep, theirs]);
      }
    }
  });
});
