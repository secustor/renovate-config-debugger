import { expect, test } from "@playwright/test";
import {
  gotoAppAtDefaultConfig,
  loadRepo,
  openLayerFile,
  openRepoForm,
  openTab,
  runAndAwaitResult,
} from "./helpers";

test("a private repository without a config loads with its bot's global config", async ({
  page,
}) => {
  const tokens = new Set<string | undefined>();
  await page.route(/^https:\/\/gitlab\.corp\.example\//, async (route) => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    tokens.add(request.headers()["private-token"] ?? request.headers()["authorization"]);
    const url = decodeURIComponent(request.url());
    if (/\/repository\/tree/.test(url)) {
      await route.fulfill({ status: 200, headers, json: [] });
    } else if (url.endsWith("/projects/team/app")) {
      await route.fulfill({ status: 200, headers, json: { default_branch: "main" } });
    } else {
      await route.fulfill({ status: 404, headers, body: "{}" });
    }
  });

  await gotoAppAtDefaultConfig(page);
  await (await openLayerFile(page, "global")).fill('{ "labels": ["from-bot"] }');
  await openRepoForm(page);
  await page
    .getByRole("textbox", { name: "Repository", exact: true })
    .fill("https://gitlab.corp.example/team/app");
  await expect(page.getByLabel("API address")).toHaveValue("https://gitlab.corp.example/api/v4");
  await page.getByRole("button", { name: "Add a token for gitlab.corp.example" }).click();
  await page.getByLabel("Token for gitlab.corp.example").fill("glpat-corp");
  await loadRepo(page);

  await expect(page.getByText("No Renovate config in team/app")).toBeVisible();
  await openTab(page, "effective");
  await page
    .locator("#panel-effective")
    .getByRole("button", { name: /^labels/ })
    .click();
  await expect(page.locator("#panel-effective")).toContainText("from-bot");
  expect([...tokens].every((token) => token?.includes("glpat-corp"))).toBe(true);
});

test("an empty global config offers an example, and it runs", async ({ page }) => {
  await gotoAppAtDefaultConfig(page);
  const editor = await openLayerFile(page, "global");
  await page.getByRole("button", { name: "Use an example" }).click();
  await expect(editor).toContainText("globalExtends");
  await expect(page.getByRole("button", { name: "Use an example" })).toHaveCount(0);
  await runAndAwaitResult(page);
});
