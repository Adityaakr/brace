import { expect, test } from "@playwright/test";

// Five sections; the board sits under Markets, receipts and accuracy under Proof, Alerts is the header bell.
const SECTIONS: [string, RegExp, string | null][] = [
  ["/today", /Game day for your whole book/, "Today"],
  ["/events", /fixture list/, "Events"],
  ["/markets", /Every Phoenix perp/, "Markets"],
  ["/markets/predictions", /odds behind the slate/, "Markets"],
  ["/risk", /Your book/, "My risk"],
  ["/board", /Open interest at risk/, "Markets"],
  ["/receipts", /Quoted before/, "Proof"],
  ["/calibration", /./, "Proof"],
  ["/alerts", /heads-up before the print/, null],
];

test("every product section renders and marks itself in the nav", async ({ page, isMobile }) => {
  for (const [path, heading, label] of SECTIONS) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByRole("heading", { level: 1 }), path).toContainText(heading);
    if (!isMobile && label) {
      await expect(page.getByRole("navigation", { name: "Sections" }).first().getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
    }
    if (!label) await expect(page.getByRole("banner").getByRole("link", { name: "Alerts" })).toHaveAttribute("aria-current", "page");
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

test("phones get the same five sections in a tab bar, and Proof holds receipts and accuracy", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone-only tab bar");
  await page.goto("/today");
  const bar = page.getByRole("navigation", { name: "Sections" }).last();
  await expect(bar.getByRole("link")).toHaveCount(5);
  await bar.getByRole("link", { name: "Proof" }).click();
  await expect(page).toHaveURL(/\/receipts$/);
  await page.getByRole("navigation", { name: "Proof views" }).getByRole("link", { name: "Accuracy" }).click();
  await expect(page).toHaveURL(/\/calibration$/);
});

test("Today is a command center: the book against the next prints, one tap to neutralize", async ({ page }) => {
  await page.goto("/today");
  // No book saved on this device: the paste field and the demo book, labelled.
  await expect(page.getByRole("textbox", { name: /wallet address/i })).toBeVisible();
  await expect(page.getByText("Demo book · sample positions")).toBeVisible();
  const matrix = page.getByRole("table", { name: /positions against the next releases/i });
  await expect(matrix.getByRole("rowheader").first()).toContainText("SOL");
  await matrix.getByRole("link", { name: "Neutralize" }).first().click();
  await expect(page).toHaveURL(/\/w\/demo\/n\/[A-Z]+-\d+\?e=/);
});

test("the liquidation board lives under Markets", async ({ page }) => {
  await page.goto("/markets");
  await page.getByRole("navigation", { name: "Markets views" }).getByRole("link", { name: "Liquidation board" }).click();
  await expect(page).toHaveURL(/\/board$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Open interest at risk/);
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
  await expect(page.getByRole("heading", { name: /Your SOL position/ })).toBeVisible();
  await page.goto("/markets/NOPE");
  await expect(page.getByRole("heading", { name: /nothing on the slate here/i })).toBeVisible();
});
