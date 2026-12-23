import { listDatasourceNames, renovateVersion } from "@renovate-config-debugger/engine";
import { expect, test } from "vitest";
import { loadDatasourceFacts, loadGenerated, loadOptionDocs } from "./generated-data";

// On a failure run the engine's `generate:registries`; the Renovate bump PR normally does.
test("the committed files are for the pinned Renovate", async () => {
  expect(await loadOptionDocs()).toMatchObject({ ok: true });
  const facts = await loadDatasourceFacts();
  const names = facts.ok ? Object.keys(facts.data.datasources) : [];
  expect(names.toSorted()).toEqual(listDatasourceNames());
});

test("missing data and data for another version say what to run", async () => {
  const missing = await loadGenerated("text is", () => Promise.reject(new Error("no such file")));
  expect(JSON.stringify(missing)).toMatch(/is missing.*generate:registries/);
  const stale = await loadGenerated("text is", () => Promise.resolve({ renovateVersion: "1.2.3" }));
  expect(JSON.stringify(stale)).toContain(
    `is for Renovate 1.2.3, not the pinned ${renovateVersion}`,
  );
});
