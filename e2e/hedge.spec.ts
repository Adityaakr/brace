import { expect, test, type Page } from "@playwright/test";

/*
 * The Hedge and Neutralize section (/hedge, /hedge/neutralize) with no wallet:
 * a sample position on the live SOL market, labelled as one, priced by the
 * Neutralize ticket's plays. World's quote is answered as a deployment without
 * a World key does, so this runs the same in CI and locally. Nothing here can
 * sign: a sample has nothing to sign, and the page says so.
 */
const WORLD_OFF = "World quotes are off on this deployment: no World API key is set.";

async function keyless(page: Page) {
  await page.route(/\/api\/world\/quote/, (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ state: "unavailable", kind: "hedge", eventId: "x", reason: WORLD_OFF, fallback: null }) }),
  );
  await page.route(/\/api\/markets\/quote/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ tickets: [], gate: {}, venues: [], cost: { upstreamCalls: 0, cacheHits: 0, ms: 0 }, skipped: [{ kind: "hedge", reason: "No venue lists a contract for this yet." }] }),
    }),
  );
}

test("Hedge: a labelled sample, the four steps, the payoff, and nothing to sign", async ({ page }) => {
  test.setTimeout(90_000);
  await keyless(page);
  await page.goto("/hedge");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hedge and neutralize");
  await expect(page.getByRole("navigation", { name: "Hedge and neutralize views" }).getByRole("link", { name: "Hedge", exact: true })).toHaveAttribute("aria-current", "page");
  const calc = page.locator("#calculator");
  await expect(calc).toBeVisible({ timeout: 30_000 });
  await expect(calc.getByText("Sample", { exact: true }).first()).toBeVisible();
  // Position, release risk, action, outcome.
  const steps = calc.getByRole("list", { name: "Step by step" }).getByRole("listitem");
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(0)).toContainText("SOL");
  await expect(steps.nth(1)).toContainText("Liq odds through it");
  // The chart, and the same figures as a table: five scenarios.
  await expect(calc.getByRole("img", { name: /Profit and loss through the window/ })).toBeVisible();
  await expect(calc.getByRole("table").getByRole("row")).toHaveCount(6);
  // Both hedge methods, one selected; picking the other keeps it in the URL.
  const methods = calc.getByRole("tablist", { name: "Hedge method" });
  await expect(methods.getByRole("tab")).toHaveCount(2);
  await methods.getByRole("tab", { name: /Hourly floor/ }).click();
  await expect(methods.getByRole("tab", { name: /Hourly floor/ })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/m=floor/);
  // A sample never offers a buy.
  await expect(page.getByTestId("hedge-action")).toContainText("nothing to sign");
  await expect(page.getByTestId("world-buy")).toHaveCount(0);
  // Fees are listed line by line, with a total.
  await expect(calc.getByText("Total", { exact: true })).toBeVisible();
});

test("Neutralize: Timeout and Go flat price on the sample; the sample's side reprices from the URL", async ({ page }) => {
  test.setTimeout(90_000);
  await keyless(page);
  await page.goto("/hedge/neutralize?sym=SOL&side=long&lev=20&margin=1000");
  const calc = page.locator("#calculator");
  await expect(calc).toBeVisible({ timeout: 30_000 });
  const methods = calc.getByRole("tablist", { name: "Neutralize method" });
  await expect(methods.getByRole("tab")).toHaveCount(3);
  await expect(methods.getByRole("tab", { name: /Timeout/ })).toHaveAttribute("aria-selected", "true");
  const steps = calc.getByRole("list", { name: "Step by step" }).getByRole("listitem");
  await calc.getByRole("button", { name: "2x", exact: true }).click();
  await expect(steps.nth(2)).toContainText("Cut to 2x before the print");
  await expect(page).toHaveURL(/t=2/);
  // Exact legs: the cut and the restore.
  await expect(calc.getByText("Restore the size you cut")).toBeVisible();

  await methods.getByRole("tab", { name: /Go flat/ }).click();
  await expect(steps.nth(2)).toContainText("Close it all before the print");
  await expect(steps.nth(3)).toContainText("<0.01%");
  await expect(calc.getByRole("columnheader", { name: "With Go flat" })).toBeVisible();

  // Short: the server reprices the sample; the heading and steps follow.
  await calc.getByRole("button", { name: "Short", exact: true }).click();
  // The URL moves when the server's reprice commits: Phoenix reads, cold in CI.
  await expect(page).toHaveURL(/side=short/, { timeout: 30_000 });
  await expect(calc.getByRole("heading", { level: 2 })).toContainText("SOL short", { timeout: 30_000 });
  await expect(page.getByTestId("hedge-action")).toContainText("nothing to sign");
});

test("worked examples open in the calculator", async ({ page }) => {
  test.setTimeout(90_000);
  await keyless(page);
  await page.goto("/hedge/neutralize");
  const ex = page.getByTestId("hedge-example").first();
  await expect(ex).toBeVisible({ timeout: 30_000 });
  const href = await ex.getAttribute("href");
  expect(href).toMatch(/^\/hedge\/neutralize\?sym=[A-Z]+&side=(long|short)&lev=\d+/);
  await ex.click();
  await expect(page).toHaveURL(/\/hedge\/neutralize\?sym=/, { timeout: 30_000 });
  await expect(page.locator("#calculator")).toBeVisible({ timeout: 30_000 });
});

test("a shared link opens on its method", async ({ page }) => {
  test.setTimeout(60_000);
  await keyless(page);
  await page.goto("/hedge/neutralize?m=flat");
  await expect(page.locator("#calculator").getByRole("tab", { name: /Go flat/ })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await page.goto("/hedge?m=floor");
  await expect(page.locator("#calculator").getByRole("tab", { name: /Hourly floor/ })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
});
