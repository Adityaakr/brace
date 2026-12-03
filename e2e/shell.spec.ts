import { expect, test } from "@playwright/test";

const SECTIONS: [string, RegExp, string][] = [
  ["/today", /Game day for your whole book/, "Today"],
  ["/events", /fixture list/, "Events"],
  ["/markets", /Every Phoenix perp/, "Markets"],
  ["/markets/predictions", /odds behind the slate/, "Markets"],
  ["/risk", /Your book/, "My risk"],
  ["/board", /Open interest at risk/, "Board"],
  ["/receipts", /Quoted before/, "Receipts"],
  ["/calibration", /./, "Accuracy"],
  ["/alerts", /heads-up before the print/, "Alerts"],
];

test("every product section renders and marks itself in the nav", async ({ page, isMobile }) => {
  for (const [path, heading, label] of SECTIONS) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByRole("heading", { level: 1 }), path).toContainText(heading);
    if (!isMobile) {
      await expect(page.getByRole("navigation", { name: "Sections" }).first().getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
    }
  }
});

test("markets list every Phoenix perp and filter in place", async ({ page }) => {
  await page.goto("/markets");
  const rows = page.locator("#markets-table tbody tr");
  expect(await rows.count()).toBeGreaterThan(50);
  await page.getByRole("searchbox").fill("SOL");
  await expect(page.locator("#markets-table tbody tr:visible").first()).toContainText("SOL");
  expect(await page.locator("#markets-table tbody tr:visible").count()).toBeLessThan(10);
  await page.getByRole("link", { name: /Equities/ }).click();
  await expect(page).toHaveURL(/c=equities/);
});

test("the demo tour walks the real page and ends on the paste screen", async ({ page }) => {
  await page.goto("/w/demo?tour=1");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("1 / 6");
  for (let i = 0; i < 5; i++) await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog).toContainText("6 / 6");
  await dialog.getByRole("link", { name: /Check your own wallet/ }).click();
  await expect(page).toHaveURL(/\/risk$/);
});

test("phones get a tab bar with the rest under More", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout only");
  await page.goto("/today");
  const bar = page.getByRole("navigation", { name: "Sections" }).last();
  await bar.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /Receipts/ }).click();
  await expect(page).toHaveURL(/\/receipts$/);
});

test("the landing page tells the story with live data and no app chrome", async ({ page }) => {
  await page.goto("/");
  for (const id of ["problem", "how", "proof", "coverage", "who"]) await expect(page.locator(`#${id}`)).toBeVisible();
  await expect(page.locator(".app-header")).toBeHidden();
  await expect(page.getByRole("link", { name: "Open the app" }).first()).toBeVisible();
});

test("a market page charts the releases that move it and prices the next one", async ({ page }) => {
  await page.goto("/markets");
  await page.locator("#markets-table").getByRole("link", { name: "SOL", exact: true }).click();
  await expect(page).toHaveURL(/\/markets\/SOL$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("SOL");
  await expect(page.getByRole("heading", { name: /Liq odds through/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /SOL's calendar/ })).toBeVisible();
  await page.goto("/markets/NOPE");
  await expect(page.getByRole("heading", { name: /nothing on the slate here/i })).toBeVisible();
});
