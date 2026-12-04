import { expect, test } from "@playwright/test";

test.describe("trade terminal", () => {
  test("/trade redirects to SOL and paints market, book, chart and ticket", async ({ page, isMobile }) => {
    await page.goto("/trade");
    await expect(page).toHaveURL(/\/trade\/SOL$/);
    await expect(page.getByRole("button", { name: /SOL-PERP/ })).toBeVisible();
    // Brace's layer above the Phoenix market: the next release that moves SOL with its liq odds
    // (or a quiet fortnight), and the venue the order executes on.
    const deck = page.getByRole("region", { name: "Brace event risk for SOL" });
    await expect(deck).toBeVisible({ timeout: 20_000 });
    await expect(deck.getByText(/Next event|A quiet two weeks/).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Executes on Phoenix/ })).toBeVisible();
    if (isMobile) await page.getByRole("button", { name: "Book", exact: true }).click();
    await expect(page.getByRole("table", { name: "SOL order book" })).toBeVisible();
    await expect(page.getByText(/^Spread/)).toBeVisible();
    if (isMobile) await page.getByRole("button", { name: "Chart", exact: true }).click();
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
    if (isMobile) await page.getByRole("button", { name: "Trade", exact: true }).click();
    await expect(page.getByRole("radio", { name: "Buy / Long" })).toBeVisible();
    // Signed out: one clear way in, never a demo book.
    await expect(page.getByText(/demo book/i)).toHaveCount(0);
  });

  test("ticket prices a market order without signing in", async ({ page, isMobile }) => {
    await page.goto("/trade/SOL");
    if (isMobile) await page.getByRole("button", { name: "Trade", exact: true }).click();
    await page.getByRole("radio", { name: "Isolated" }).click();
    await page.getByRole("textbox", { name: /Order size/ }).fill("500");
    await expect(page.getByText("Est. liquidation")).toBeVisible();
    await expect(page.getByLabel("Event risk of this order")).toBeVisible();
    await expect(page.getByText(/Liq odds through the next release/).first()).toBeVisible();
  });

  test("market picker searches and switches markets", async ({ page, isMobile }) => {
    test.skip(isMobile, "keyboard flow covered on desktop");
    await page.goto("/trade/SOL");
    await page.getByRole("button", { name: /SOL-PERP/ }).click();
    await page.getByRole("combobox", { name: "Search markets" }).fill("BTC");
    await page.keyboard.press("Enter");
    // The list loads on open from /api/v1/markets, then BTC renders: both are cold on a fresh e2e server.
    await expect(page).toHaveURL(/\/trade\/BTC$/, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: /BTC-PERP/ })).toBeVisible({ timeout: 20_000 });
  });

  test("unknown markets show not found", async ({ page }) => {
    // The terminal streams inside Suspense, so the status is already sent; the body is the 404 page.
    await page.goto("/trade/NOTAMARKET");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Nothing on the slate here/i);
    await expect(page.getByRole("button", { name: /NOTAMARKET-PERP/ })).toHaveCount(0);
  });
});
