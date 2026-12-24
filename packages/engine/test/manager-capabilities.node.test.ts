/** The range strategies of the managers, which `renovate-adapter.ts` imports one by one. */
import { allManagersList, get, getRangeStrategy } from "renovate/dist/modules/manager/index.js";
import { describe, expect, it } from "vitest";
import { managerRangeStrategies } from "../src/renovate-adapter";
import { effectiveRangeStrategy } from "../src/simulate-effects";

it("managerRangeStrategies names the managers that implement getRangeStrategy", () => {
  const implementing = allManagersList.filter((manager) => get(manager, "getRangeStrategy"));
  expect(Object.keys(managerRangeStrategies).toSorted()).toEqual(implementing.toSorted());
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
        const ours = effectiveRangeStrategy({ rangeStrategy }, { manager, ...dep });
        const theirs = getRangeStrategy({ rangeStrategy, manager, ...dep });
        expect([manager, dep, ours?.effective ?? null]).toEqual([manager, dep, theirs]);
      }
    }
  });
});
