import { renovateVersion } from "@renovate-config-debugger/engine";
import { expect, test } from "vitest";
import { loadOptionDocs } from "./option-docs-data";

test("the committed text is for the pinned Renovate", async () => {
  const docs = await loadOptionDocs();
  // On a failure run `generate:option-docs`; the Renovate bump PR normally does.
  expect(docs).toMatchObject({ ok: true });
});

test("missing data and data for another version say what to run", async () => {
  const missing = await loadOptionDocs(() => Promise.reject(new Error("no such file")));
  expect(missing).toMatchObject({ ok: false });
  expect(JSON.stringify(missing)).toMatch(/is missing.*generate:option-docs/);
  const stale = await loadOptionDocs(() =>
    Promise.resolve({ renovateVersion: "1.2.3", sections: {} }),
  );
  expect(JSON.stringify(stale)).toContain(
    `is for Renovate 1.2.3, not the pinned ${renovateVersion}`,
  );
});
