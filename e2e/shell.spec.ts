import { expect, test } from "@playwright/test";

// Eight sections in the header on every app page, phones included (Home, Trade, Markets, Events,
// Predictions, Portfolio, Hedge, Proof); the board sits under Markets, Neutralize under Hedge,
// receipts and accuracy under Proof, Alerts is the header bell.
const SECTIONS: [string, RegExp, string | null][] = [
  ["/app", /Brace/, "Home"],
  ["/events", /fixture list/, "Events"],
  ["/markets", /Every Phoenix perp/, "Markets"],
  ["/predictions", /Prediction markets/, "Predictions"],
  ["/board", /Liquidation board/, "Markets"],
  ["/hedge", /Hedge and neutralize/, "Hedge"],
  ["/hedge/neutralize", /Hedge and neutralize/, "Hedge"],
  ["/receipts", /Receipts/, "Proof"],
  ["/calibration", /Accuracy/, "Proof"],
  ["/alerts", /Alerts/, null],
];

test("every product section renders and marks itself in the nav", async ({ page }) => {
  // Eleven pages, each cold on a fresh e2e server (Phoenix, the calendar, the crowd).
  test.setTimeout(90_000);
  for (const [path, heading, label] of SECTIONS) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByRole("heading", { level: 1 }), path).toContainText(heading);
    const nav = page.getByRole("navigation", { name: "Sections" }).first();
    await expect(nav, path).toBeVisible();
    if (label) await expect(nav.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
    if (!label) await expect(page.getByRole("banner").getByRole("link", { name: "Alerts" })).toHaveAttribute("aria-current", "page");
  }
});

test("search opens with / and jumps to a market's terminal", async ({ page, isMobile }) => {
  test.skip(isMobile, "the search field is in the desktop header");
  await page.goto("/events");
  await page.locator("body").press("/");
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox").fill("SOL");
  // The index loads on first open (cold in CI: Phoenix metadata and the calendar).
  await expect(dialog.getByRole("option", { name: /^SOL/ }).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("combobox").press("Enter");
  await expect(page).toHaveURL(/\/trade\/SOL$/);
});

test("search groups its results and walks them with the keyboard", async ({ page, isMobile }) => {
  test.skip(isMobile, "keyboard navigation; phones get the sheet test below");
  await page.goto("/events");
  await page.getByTestId("search").first().click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  const box = dialog.getByRole("combobox");
  await expect(box).toBeFocused();
  // Empty: suggestions in named sections, pages always among them, key hints in the footer.
  await expect(dialog.getByRole("group", { name: "Pages" })).toBeVisible();
  // "Top markets" by open interest, or plain "Markets" while a cold server has no prices yet.
  await expect(dialog.getByRole("group", { name: /^(Top markets|Markets)$/ })).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText("to move")).toBeVisible();
  await box.fill("SOL");
  const markets = dialog.getByRole("group", { name: "Markets" });
  await expect(markets.getByRole("option").first()).toHaveAccessibleName(/^SOL/);
  await expect(markets.getByRole("option").first().locator("mark").first()).toHaveText("SOL");
  // World markets are a group of their own when World is configured on this deployment (CI has no key).
  const world = (await (await page.request.get("/api/world/status")).json()) as { configured: boolean };
  await expect(dialog.getByRole("group", { name: "World markets" })).toHaveCount(world.configured ? 1 : 0);
  // Back to the suggestions. The first result is selected; arrows move the selection, wrapping at both ends.
  await box.fill("");
  const opts = dialog.getByRole("option");
  await expect(opts.nth(5)).toBeVisible();
  const n = await opts.count();
  expect(n).toBeGreaterThan(1);
  await expect(opts.first()).toHaveAttribute("aria-selected", "true");
  await box.press("ArrowDown");
  await expect(opts.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveAttribute("aria-activedescendant", (await opts.nth(1).getAttribute("id"))!);
  await box.press("ArrowUp");
  await box.press("ArrowUp");
  await expect(opts.nth(n - 1)).toHaveAttribute("aria-selected", "true");
  await box.press("Home");
  await expect(opts.first()).toHaveAttribute("aria-selected", "true");
  // Esc closes and hands focus back to the field.
  await box.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("search").first()).toBeFocused();
  // What was opened comes back as a recent pick.
  await page.locator("body").press("/");
  await box.fill("NVDA");
  await expect(dialog.getByRole("option", { name: /^NVDA/ }).first()).toBeVisible();
  await box.press("Enter");
  await expect(page).toHaveURL(/\/trade\/NVDA$/);
  await page.locator("body").press("/");
  await expect(dialog.getByRole("group", { name: "Recent" }).getByRole("option").first()).toHaveAccessibleName(/^NVDA/);
});

test("on phones search opens as a full-screen sheet", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  await page.goto("/app");
  await page.getByTestId("search").first().click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(dialog.getByRole("combobox")).toBeFocused();
  const vp = page.viewportSize()!;
  await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(vp.width);
  await expect.poll(async () => Math.round((await dialog.boundingBox())?.y ?? -1)).toBe(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

// Phones keep the category bar to the two pages it filters (markets and the calendar).
test("the category bar opens markets by class and the calendar by category", async ({ page, isMobile }) => {
  await page.goto(isMobile ? "/markets" : "/app");
  const cats = page.getByRole("navigation", { name: "Categories" });
  await cats.getByRole("link", { name: "Stocks" }).click();
  await expect(page).toHaveURL(/\/markets\?class=equities/);
  await cats.getByRole("link", { name: "Earnings" }).click();
  await expect(page).toHaveURL(/\/events\?cat=earnings/);
});

// The landing's calls to action open the app with its full header (a hidden landing page kept
// mounted by client navigation must not hide the app chrome).
test("landing calls to action land in the app with every section one tap away", async ({ page }) => {
  for (const [cta, url, region] of [
    ["Start trading", /\/trade\/SOL$/, /Brace event risk for SOL/],
    ["Explore the markets", /\/markets$/, null],
  ] as const) {
    await page.goto("/");
    await page.getByRole("link", { name: cta }).first().click();
    await expect(page).toHaveURL(url);
    const nav = page.getByRole("navigation", { name: "Sections" }).first();
    await expect(nav).toBeVisible();
    for (const label of ["Home", "Trade", "Markets", "Events", "Predictions", "Portfolio", "Hedge", "Proof"]) {
      await expect(nav.getByRole("link", { name: label, exact: true }), `${cta}: ${label}`).toBeAttached();
    }
    // The terminal and its event deck stream in (Phoenix, the calendar and the crowd are cold in CI).
    if (region) await expect(page.getByRole("region", { name: region })).toBeVisible({ timeout: 20_000 });
    // And back: the brand returns to the landing page, with its own header.
    await page.getByRole("banner").getByRole("link", { name: "Brace Markets home" }).first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name: "Open the app" }).first()).toBeVisible();
  }
});

test("prediction markets are a section: venues, questions and the perps each event moves", async ({ page }) => {
  await page.goto("/predictions");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prediction markets");
  // Live venues, or an honest note when none answers. Never sample odds.
  await expect(page.getByText(/Questions live|aren.t answering right now/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/sample/i)).toHaveCount(0);
  // Kalshi is off (its terms bar public display without consent): no Kalshi name anywhere on the page.
  await expect(page.getByText(/Kalshi/)).toHaveCount(0);
});

test("old sections redirect into the new ones", async ({ page }) => {
  await page.goto("/today");
  await expect(page).toHaveURL(/\/app$/);
  await page.goto("/markets/predictions");
  await expect(page).toHaveURL(/\/predictions$/);
});

test("markets list every Phoenix perp and filter in place", async ({ page }) => {
  await page.goto("/markets");
  const rows = page.locator("#markets-table tbody tr");
  expect(await rows.count()).toBeGreaterThan(50);
  await page.getByRole("searchbox", { name: "Filter markets" }).fill("SOL");
  await expect(rows.first()).toContainText("SOL");
  expect(await rows.count()).toBeLessThan(10);
  await page.getByRole("searchbox", { name: "Filter markets" }).fill("");
  await page.getByRole("toolbar", { name: "Filter markets" }).getByRole("button", { name: /Stocks/ }).click();
  await expect(rows.first()).toBeVisible();
  // Star a market: it shows under Watchlist, and survives a reload (this device).
  await page.getByRole("button", { name: /^Add .* to watchlist$/ }).first().click();
  await page.reload();
  await page.getByRole("toolbar", { name: "Filter markets" }).getByRole("button", { name: /Watchlist/ }).click();
  await expect(rows).toHaveCount(1);
  // A row opens the market's terminal.
  await rows.first().getByRole("link", { name: "Trade" }).click();
  await expect(page).toHaveURL(/\/trade\//);
});

test("phones get home and four sections in a tab bar", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone-only tab bar");
  await page.goto("/app");
  const bar = page.getByRole("navigation", { name: "Sections" }).last();
  await expect(bar.getByRole("link")).toHaveCount(5);
  await bar.getByRole("link", { name: "Events" }).click();
  await expect(page).toHaveURL(/\/events$/);
});

test("the liquidation board lives under Markets", async ({ page }) => {
  await page.goto("/markets");
  await page.getByRole("navigation", { name: "Markets views" }).getByRole("link", { name: "Liquidation board" }).click();
  await expect(page).toHaveURL(/\/board$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Liquidation board/);
});

test("a market page charts the releases that move it and prices the next one", async ({ page }) => {
  await page.goto("/markets/SOL");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("SOL");
  await expect(page.getByRole("heading", { name: /Liq odds through/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /SOL's calendar/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Your SOL position/ })).toBeVisible();
  await page.goto("/markets/NOPE");
  await expect(page.getByRole("heading", { name: /nothing on the slate here/i })).toBeVisible();
});

test("the events hub shows the fortnight, filters, prices at a leverage and opens each event", async ({ page }) => {
  await page.goto("/events");
  // Fourteen New York days as two weeks with their load, and the next high-impact event opened up.
  const thisWeek = page.getByRole("list", { name: /^This week, / });
  await expect(thisWeek.getByRole("listitem")).toHaveCount(7);
  await expect(page.getByRole("list", { name: /^Next week, / }).getByRole("listitem")).toHaveCount(7);
  await expect(page.getByRole("list", { name: "How loaded a day is" }).getByRole("listitem")).toHaveCount(5);
  await expect(page.getByText("Next high impact", { exact: true })).toBeVisible();
  await expect(page.getByText("What this means").first()).toBeVisible();

  // Picking a day lists only that day, marks it, and one chip puts every day back.
  const day = page.locator('section[aria-labelledby="week-h"] ol a').first();
  const key = (await day.getAttribute("href"))!.match(/day=([\d-]+)/)![1]!;
  await day.click();
  await expect(page).toHaveURL(new RegExp(`day=${key}`));
  await expect(page.locator('section[aria-labelledby="week-h"] ol a[aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('section[id^="d-"]')).toHaveCount(1);
  await expect(page.locator(`section#d-${key}`)).toBeVisible();
  await page.getByRole("link", { name: /Show every day$/ }).first().click();
  await expect(page).not.toHaveURL(/day=/);

  // Filters and the leverage choice keep each other.
  await page.getByRole("navigation", { name: "Event categories" }).getByRole("link", { name: /^Rates/ }).click();
  await expect(page).toHaveURL(/cat=rates/);
  await page.getByRole("navigation", { name: "Liq odds at" }).getByRole("link", { name: "5x", exact: true }).click();
  await expect(page).toHaveURL(/cat=rates/);
  await expect(page).toHaveURL(/lev=5/);
  await expect(page.getByRole("navigation", { name: "Liq odds at" }).getByRole("link", { name: "5x", exact: true })).toHaveAttribute("aria-current", "page");

  // A row opens into its analysis without leaving the page, then into its event page.
  const row = page.locator('section[id^="d-"] details').first();
  await row.locator("summary").click();
  await expect(row).toHaveAttribute("open", "");
  await expect(row.getByText("What this means")).toBeVisible();
  await expect(row.locator("[data-ask-brace=event]")).toHaveCount(1);
  // Nothing on the page is wider than the screen with a row open.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  const open = row.getByRole("link", { name: /^Open the event: / });
  const title = (await open.getAttribute("aria-label"))!.replace("Open the event: ", "");
  await open.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(page.getByRole("heading", { name: "How it moves Phoenix markets" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "How it moved after past releases" })).toBeVisible();
  await expect(page.getByText(/sample/i)).toHaveCount(0);
});

test("an event page reads its numbers in one sentence and shows past releases", async ({ page }) => {
  // The next Fed decision, whatever its date (one falls in every 60 days).
  await page.goto("/events?cat=rates&span=60");
  const fed = await page.locator('a[href^="/e/fed-"]').first().getAttribute("href");
  await page.goto(fed!);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Fed decision");
  await expect(page.getByText("What this means")).toBeVisible();
  const past = page.getByRole("region", { name: "How it moved after past releases" });
  await expect(past.getByRole("row")).toHaveCount(4);
  await expect(past.getByRole("cell", { name: "BTC", exact: true })).toBeVisible();
  await expect(page.locator("[data-ask-brace=event][data-ask-id]")).toHaveCount(1);
});

test("the markets list leads with the events moving it, each analysed", async ({ page }) => {
  await page.goto("/markets");
  const band = page.getByRole("region", { name: "Events moving these markets" });
  const cards = band.getByRole("listitem").filter({ hasText: "What this means" });
  await expect(cards.first()).toBeVisible();
  // Each card names the past-release history or says there is not enough of it.
  await expect(cards.first().getByText(/After the last \d+|Not enough history/)).toBeVisible();
  await expect(cards.first().locator('a[href^="/trade/"]').first()).toBeVisible();
});

test("portfolio asks a signed-out visitor to sign in, and any wallet opens read-only", async ({ page }) => {
  await page.goto("/portfolio");
  await expect(page.getByRole("heading", { name: /sign in to see your account/i })).toBeVisible();
  await page.getByRole("textbox", { name: /wallet address/i }).fill("J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH");
  await page.getByRole("button", { name: /view wallet/i }).click();
  await expect(page).toHaveURL(/\/w\/J7cQ/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Wallet");
  const tabs = page.getByRole("navigation", { name: "Portfolio views" });
  // The account streams in after the heading (live Phoenix reads, cold in CI).
  await expect(tabs.getByRole("link", { name: /Positions/ })).toHaveAttribute("aria-current", "page", { timeout: 20_000 });
  // Read-only: no funds buttons.
  await expect(page.getByRole("button", { name: "Deposit" })).toHaveCount(0);
  await tabs.getByRole("link", { name: /Trade history/ }).click();
  // The URL changes once the tab's data (100 fills, cold in CI) arrives.
  await expect(page).toHaveURL(/tab=trades/, { timeout: 20_000 });
});

test("the demo wallet is gone", async ({ page }) => {
  await page.goto("/w/demo");
  await expect(page).toHaveURL(/\/portfolio$/);
});

test("terms and privacy are one page with a privacy anchor", async ({ page }) => {
  const res = await page.goto("/terms#privacy");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Terms and privacy");
  await expect(page.locator("#privacy").getByRole("heading", { name: "Privacy" })).toBeVisible();
  await expect(page.getByText(/never holds a private key/)).toBeVisible();
});

// Back restores Next's cached render, however old: past 30 s the page re-reads the server
// (app/_components/shell/Freshness.tsx), without a reload.
test("Back to a page left over 30 s ago re-reads its data in place", async ({ page, isMobile }) => {
  test.skip(isMobile, "the section links are in the desktop header");
  await page.clock.install();
  await page.goto("/markets");
  await page.evaluate(() => ((window as { __doc?: number }).__doc = 1));
  await page.getByRole("navigation", { name: "Sections" }).first().getByRole("link", { name: "Events" }).click();
  await expect(page).toHaveURL(/\/events$/);
  await page.clock.fastForward(31_000);
  const refresh = page.waitForRequest((r) => r.url().includes("/markets?_rsc=") && !!r.headers()["rsc"] && !r.headers()["next-router-prefetch"]);
  await page.goBack();
  await expect(page).toHaveURL(/\/markets$/);
  await refresh;
  expect(await page.evaluate(() => (window as { __doc?: number }).__doc)).toBe(1);
});
