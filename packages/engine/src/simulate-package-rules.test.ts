import { describe, expect, it } from "vitest";
import { diffKeys } from "./simulate-package-rules";

describe("diffKeys", () => {
  it("reports added, removed and changed keys with before/after", () => {
    expect(
      diffKeys({ kept: 1, dropped: 2, changed: 3 }, { kept: 1, changed: 4, added: 5 }),
    ).toEqual([
      { key: "dropped", before: 2 },
      { key: "changed", before: 3, after: 4 },
      { key: "added", after: 5 },
    ]);
  });

  /** The consumer half of the `jsonEqual` order-sensitivity pin in
   *  `json.test.ts`. */
  it("reports a key whose object value was only REORDERED as changed", () => {
    expect(diffKeys({ constraints: { a: 1, b: 2 } }, { constraints: { b: 2, a: 1 } })).toEqual([
      { key: "constraints", before: { a: 1, b: 2 }, after: { b: 2, a: 1 } },
    ]);
  });
});
