import { expect, test } from "@playwright/test";
import { gotoAppAtDefaultConfig, loadRepo, openRepoForm, openTab, tabPanel } from "./helpers";

/**
 * The Dependencies tab's repo walk, end to end against a stubbed GitHub API
 * (no live network), through the PRODUCTION bundle.
 *
 * Why it needs the bundle: the dockerfile, docker-compose and gitlabci
 * extractors share a chunk with `tar` (renovate's apk datasource imports it at
 * module scope). Left real, `tar`'s Minipass classes extend the named
 * `EventEmitter` export of `node:events`, which Vite's browser-external facade
 * leaves undefined — so the chunk threw "Class extends value undefined is not a
 * constructor or null" on load and every one of those extractors reported
 * "extraction failed". The vitest projects run the same sources under Node,
 * where `node:events` is real, so only a built bundle can see it. npm's
 * extractor does not share the chunk, which is why a repo's package.json kept
 * extracting while its Dockerfile and compose file silently did not.
 */

const API = "https://api.github.com/repos/acme/app";
const FILES: Record<string, string> = {
  "renovate.json": JSON.stringify({ extends: ["config:recommended"] }),
  Dockerfile: "FROM node:22.1.0-alpine\n",
  "docker-compose.yml": "services:\n  db:\n    image: postgres:16.15-alpine\n",
  ".gitlab-ci.yml": "build:\n  image: node:24-trixie-slim\n  script:\n    - echo hi\n",
};

test("dockerfile, docker-compose and gitlabci files yield dependencies in the browser bundle", async ({
  page,
}) => {
  await page.route(/^https:\/\/api\.github\.com\//, async (route) => {
    const url = route.request().url();
    const headers = { "access-control-allow-origin": "*" };
    if (url.startsWith(`${API}/git/trees/`)) {
      const tree = Object.keys(FILES).map((path) => ({ path, type: "blob" }));
      await route.fulfill({
        status: 200,
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ tree, truncated: false }),
      });
      return;
    }
    const path = decodeURIComponent(url.slice(`${API}/contents/`.length).split("?")[0] ?? "");
    const body = url.startsWith(`${API}/contents/`) ? FILES[path] : undefined;
    await route.fulfill({
      status: body === undefined ? 404 : 200,
      headers: { ...headers, "content-type": "text/plain" },
      body: body ?? "not found",
    });
  });

  await gotoAppAtDefaultConfig(page);
  await openRepoForm(page);
  await loadRepo(page, "acme/app");
  await openTab(page, "deps");

  const panel = tabPanel(page, "deps");
  await expect(panel).toContainText("22.1.0-alpine");
  await expect(panel).toContainText("postgres");
  await expect(panel).toContainText("24-trixie-slim");
  await expect(panel).not.toContainText("extraction failed");
});
