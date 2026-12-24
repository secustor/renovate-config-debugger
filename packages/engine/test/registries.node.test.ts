/** The lists behind the config-builder's dropdowns; generated-data.node.test.ts guards drift. */
import { describe, expect, it } from "vitest";
import { listDatasourceNames, listManagerNames } from "../src/index";

describe("listDatasourceNames", () => {
  it("returns a non-empty, sorted list of Renovate's built-in datasources", () => {
    const names = listDatasourceNames();
    expect(names.length).toBeGreaterThan(0);
    expect(names).toEqual([...names].toSorted());
    for (const expected of ["npm", "docker", "github-tags", "pypi", "maven"]) {
      expect(names).toContain(expected);
    }
  });
});

describe("listManagerNames", () => {
  it("returns a non-empty, sorted list of Renovate's built-in managers", () => {
    const names = listManagerNames();
    expect(names.length).toBeGreaterThan(0);
    expect(names).toEqual([...names].toSorted());
    for (const expected of ["npm", "dockerfile", "github-actions", "gradle"]) {
      expect(names).toContain(expected);
    }
  });
});
