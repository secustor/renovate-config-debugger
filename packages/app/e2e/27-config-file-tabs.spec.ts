import { expect, test } from "@playwright/test";
import {
  gotoAppAtDefaultConfig,
  openLayerFile,
  openTab,
  openToolbarMenu,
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
  const tabs = page.locator(".file-tabs > :not(.file-picker)");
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

  // The same in the narrower column beside the results, while it still has tabs.
  await page.setViewportSize({ width: 1500, height: 900 });
  await runAndAwaitResult(page);
  // The run's entrance animation moves the whole column.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
  );
  await expect(page.locator(".file-picker")).toBeHidden();
  const beside = await boxes();
  await openLayerFile(page, "inherit");
  expect(await boxes()).toEqual(beside);
});

test("the shell's toolbar stays on one row at every width", async ({ page }) => {
  await gotoAppAtDefaultConfig(page);
  await runAndAwaitResult(page);
  const bar = page.locator(".toolbar");
  const run = bar.locator("button.run-button");
  const load = bar.locator(".toolbar-load");

  async function expectOneRow(layers: number) {
    for (let width = 380; width <= 1800; width += 20) {
      await page.setViewportSize({ width, height: 900 });
      const { height, rowHeight, overflow } = await bar.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        rowHeight: Math.max(
          ...[...el.children].map((child) => child.getBoundingClientRect().height),
        ),
        overflow: el.scrollWidth - el.clientWidth,
      }));
      const at = `${layers} layers in a ${width}px window`;
      expect(height, at).toBeLessThanOrEqual(rowHeight + 1);
      expect(rowHeight, at).toBeLessThan(40);
      expect(overflow, at).toBeLessThanOrEqual(0);
      await expect(run, at).toBeInViewport({ ratio: 1 });
    }
    // Stacked above the results, the bar has room for everything.
    await page.setViewportSize({ width: 900, height: 900 });
    await expect(load).toBeVisible();
    await expect(page.locator(".file-picker:visible")).toHaveCount(0);
  }

  await expectOneRow(0);
  await openLayerFile(page, "global");
  await expectOneRow(1);
  await openLayerFile(page, "inherit");
  await expectOneRow(2);
});

test("a narrow column keeps every document and action reachable", async ({ page }) => {
  await gotoAppAtDefaultConfig(page);
  await openLayerFile(page, "global");
  await openLayerFile(page, "inherit");
  await runAndAwaitResult(page);
  await page.setViewportSize({ width: 1000, height: 900 });

  const picker = page.getByRole("combobox", { name: "Config file", exact: true });
  await expect(picker).toHaveValue("inherit");
  await expect(page.locator(".file-picker-count")).toHaveText("3 of 3");
  await picker.selectOption("global");
  await expect(page.locator(".file-picker-count")).toHaveText("2 of 3");
  // Removing the layer on screen keeps the keyboard on the picker.
  await page.getByRole("button", { name: "Remove global config" }).click();
  await expect(picker).toHaveValue("renovate.json");
  await expect(picker).toBeFocused();

  // Load moved into the menu, and closing its form comes back to the menu.
  const menu = await openToolbarMenu(page);
  await menu.getByRole("button", { name: "Load repo or log…" }).click();
  await expect(page.locator(".repo-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".repo-panel")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();
});
