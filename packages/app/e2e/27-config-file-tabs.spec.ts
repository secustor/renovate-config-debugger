import { expect, test } from "@playwright/test";
import {
  gotoAppAtDefaultConfig,
  openLayerFile,
  openTab,
  resultsPanel,
  runAndAwaitResult,
} from "./helpers";

test("a global config can be added before the first run, and reaches it", async ({ page }) => {
  await gotoAppAtDefaultConfig(page);
  const editor = await openLayerFile(page, "global");
  await editor.fill('{\n  // comments are fine here\n  "labels": ["from-global"],\n}');
  await runAndAwaitResult(page);
  await openTab(page, "effective");
  await page
    .locator("#panel-effective")
    .getByRole("button", { name: /^labels/ })
    .click();
  await expect(page.locator("#panel-effective")).toContainText("from-global");

  // Removing the tab runs without the layer.
  await page.getByRole("button", { name: "Remove global config" }).click();
  await expect(page.getByLabel("Config file name")).toBeVisible();
  await expect(page.locator(".layer-file")).toHaveCount(0);
});

test("a share link leaves the global config's credentials behind", async ({ page }) => {
  await gotoAppAtDefaultConfig(page);
  const editor = await openLayerFile(page, "global");
  await editor.fill('{ "labels": ["kept"], "token": "glpat-secret" }');
  await runAndAwaitResult(page);
  await page.locator(".app-header").getByRole("button", { name: "Share" }).click();
  await expect.poll(() => page.url(), { timeout: 15_000 }).toContain("#config=");
  const url = page.url();

  await page.goto("about:blank");
  await page.goto(url);
  await expect(resultsPanel(page)).toBeVisible({ timeout: 30_000 });
  const opened = await openLayerFile(page, "global");
  await expect(opened).toContainText("kept");
  await expect(opened).not.toContainText("token");
});

test("the editor knows the options of the layer on screen", async ({ page }) => {
  await gotoAppAtDefaultConfig(page);
  const flagged = page.locator(".layer-file .cm-lintRange");

  const global = await openLayerFile(page, "global");
  await global.fill('{ "platform": "nope" }');
  await expect(flagged).toHaveText('"nope"', { timeout: 30_000 });
  await global.fill('{ "platform": "gitlab", "onboarding": false }');
  await expect(flagged).toHaveCount(0);
  await global.fill("");
  await global.pressSequentially('{ "onboardingB', { delay: 50 });
  await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("onboardingBranch");

  // Only the bot itself may choose its platform.
  const inherited = await openLayerFile(page, "inherit");
  await inherited.fill('{ "platform": "gitlab" }');
  await expect(page.locator(".layer-file .cm-lintPoint")).toHaveCount(1);
});

test("switching documents moves none of the tabs", async ({ page }) => {
  await gotoAppAtDefaultConfig(page);
  await openLayerFile(page, "global");
  await openLayerFile(page, "inherit");
  const tabs = page.locator(".file-tabs > *");
  const boxes = () =>
    tabs.evaluateAll((els) =>
      els.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      }),
    );
  const before = await boxes();
  expect(before).toHaveLength(3);
  await openLayerFile(page, "global");
  expect(await boxes()).toEqual(before);
  await page.getByRole("button", { name: "renovate.json", exact: true }).click();
  await expect(page.getByLabel("Config file name")).toBeVisible();
  expect(await boxes()).toEqual(before);

  // The same in the narrower column beside the results.
  await runAndAwaitResult(page);
  // The run's entrance animation moves the whole column.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
  );
  const beside = await boxes();
  await openLayerFile(page, "inherit");
  expect(await boxes()).toEqual(beside);
});
