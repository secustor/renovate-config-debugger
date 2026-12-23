/** Fails when a Renovate update adds or removes a manager function that the
 *  hand-kept tables name. */
import { allManagersList, get } from "renovate/dist/modules/manager/index.js";
import { expect, it } from "vitest";
import { UPDATE_DEPENDENCY_MANAGERS } from "../src/manager-capabilities";

it.each([["updateDependency", UPDATE_DEPENDENCY_MANAGERS]])(
  "%s: the table names the managers that implement it",
  (name, table) => {
    expect(allManagersList.filter((manager) => get(manager, name))).toEqual(table);
  },
);
