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

  test("the event deck swaps the picked event in place and rings the ticket's leverage", async ({ page, isMobile }) => {
    test.skip(isMobile, "the three cards swipe on phones; the swap itself is the same component");
    await page.goto("/trade/SOL");
    const deck = page.getByRole("region", { name: "Brace event risk for SOL" });
    await expect(deck).toBeVisible({ timeout: 20_000 });
    const rows = deck.getByRole("list").last().getByRole("button");
    test.skip((await rows.count()) < 2, "fewer than two events move SOL in the next 14 days");
    // The heat table always holds the ticket's leverage as a column.
    await expect(deck.getByRole("table", { name: /Liq odds through .* by leverage/ }).getByText("(your ticket)")).toHaveCount(1);
    await rows.nth(1).click();
    await expect(rows.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(deck.getByText("Selected event")).toBeVisible();
    // One event card, one crowd card: the pick replaces the card, never stacks a second one.
    await expect(deck.getByText(/^(Next|Selected) event$/)).toHaveCount(1);
    await expect(deck.getByRole("article", { name: "What the prediction markets price" })).toHaveCount(1);
    await expect(deck.getByRole("heading", { name: "What this means" })).toHaveCount(1);
  });

  test("ticket prices a market order without signing in", async ({ page, isMobile }) => {
    await page.goto("/trade/SOL");
    if (isMobile) await page.getByRole("button", { name: "Trade", exact: true }).click();
    await page.getByRole("radio", { name: "Isolated" }).click();
    await page.getByRole("textbox", { name: /Order size/ }).fill("500");
    await expect(page.getByText("Est. liquidation")).toBeVisible();
    const card = page.getByLabel("Liquidation odds of this order");
    await expect(card).toBeVisible();
    await expect(card.getByText(/Through the hold/)).toBeVisible();
    await expect(card.getByText("The release adds")).toBeVisible();
    await expect(card.getByText("The crowd")).toBeVisible();
    // Fix my odds sizes by risk: pick the odds you accept through the hold, get a leverage.
    await card.getByRole("button", { name: "Fix my odds" }).click();
    await card.getByRole("radio", { name: "1%" }).click();
    await expect(card.getByText(/Cut to|already sits under|No leverage keeps/)).toBeVisible();
    // Option (c): World cover for SOL (a Fed hedge or the release hour's round), live or saying why not.
    await expect(card.getByTestId("world-fix")).toBeVisible({ timeout: 20_000 });
    await expect(card.getByTestId("world-fix")).toContainText(/World/);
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

  test("market picker on a phone is a sheet: the list scrolls, the page stays put, the pills are whole", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the bottom sheet is the phone layout");
    await page.goto("/trade/SOL");
    await page.getByRole("button", { name: /SOL-PERP/ }).click();
    const sheet = page.getByRole("dialog", { name: "Switch market" });
    await expect(sheet).toBeVisible();
    // No keyboard on open: the search is not focused on a touch screen.
    await expect(page.getByRole("combobox", { name: "Search markets" })).not.toBeFocused();
    const list = sheet.getByRole("listbox", { name: "Markets" });
    await expect(list.getByRole("option").nth(15)).toBeVisible({ timeout: 20_000 });
    // Each class pill is drawn at full height (they were once squashed under the column heads).
    const pill = sheet.getByRole("button", { name: /^Crypto/ });
    expect((await pill.boundingBox())!.height).toBeGreaterThanOrEqual(28);
    const pageY = await page.evaluate(() => scrollY);
    await list.evaluate((el) => el.scrollBy(0, 600));
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe("hidden");
    expect(await page.evaluate(() => scrollY)).toBe(pageY);
    // Filtering by class keeps working, and closing gives the page its scroll back.
    await pill.click();
    await expect(pill).toHaveAttribute("aria-pressed", "true");
    await sheet.getByRole("button", { name: "Close market list" }).click();
    await expect(sheet).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");
  });

  test("unknown markets show not found", async ({ page }) => {
    // The terminal streams inside Suspense, so the status is already sent; the body is the 404 page.
    await page.goto("/trade/NOTAMARKET");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Nothing on the slate here/i);
    await expect(page.getByRole("button", { name: /NOTAMARKET-PERP/ })).toHaveCount(0);
  });
});
