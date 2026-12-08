import { expect, test } from "@playwright/test";

// /proof's backtest board renders from committed data (docs/calibration/proof.json
// and backtest.json), so everything but the live receipts timeline is
// deterministic; the timeline reads the receipts store and only has to render.

test("/proof charts the backtest: headline, running record, metrics, markets, heatmap, misses and receipts", async ({ page }) => {
  const res = await page.goto("/proof");
  expect(res?.status()).toBe(200);
  const board = page.locator("section#backtest");
  await expect(board.getByRole("heading", { level: 2 })).toContainText("release by release");

  // The headline strip, sample sizes first.
  const ticker = board.getByLabel(/Backtest headline/);
  for (const t of ["Releases", "Quotes", "Touched", "Expected", "Brier"]) await expect(ticker).toContainText(t);

  // The running record: a labelled figure per scope, CSS tabs switch them.
  await expect(board.locator("figure[aria-labelledby='rec-core-cap']")).toBeVisible();
  await board.getByRole("radiogroup", { name: "Releases" }).getByRole("radio", { name: "All six release types" }).check();
  await expect(board.locator("figure[aria-labelledby='rec-all-cap']")).toBeVisible();
  await expect(board.locator("figure[aria-labelledby='rec-core-cap']")).toBeHidden();
  await expect(board.getByLabel(/Release statistics, All six/)).toContainText("Longest run");

  // The metric panel: both price sources, the scores and the baselines.
  const metrics = board.locator("section[aria-labelledby='bt-metrics-h']");
  for (const t of ["Binance spot", "Phoenix mark", "Brier score", "Log loss", "Calibration error", "Brier vs hindsight lookup", "Out of sample"]) await expect(metrics).toContainText(t);

  // One market at every release: SOL by default, BTC on its tab.
  const paths = board.locator("section[aria-labelledby='bt-paths-h']");
  await expect(paths.locator("figure[aria-labelledby='path-SOL-cap']")).toBeVisible();
  await paths.getByRole("radiogroup", { name: "Market" }).getByRole("radio", { name: "BTC", exact: true }).check();
  await expect(paths.locator("figure[aria-labelledby='path-BTC-cap']")).toBeVisible();
  await expect(paths.getByLabel("BTC release statistics")).toContainText("20x long liquidates at");

  // Market × release type, and the misses linked to their public candles.
  await expect(board.getByRole("table", { name: /by market and release type/ }).first()).toContainText("BTC");
  const misses = board.locator("section[aria-labelledby='bt-miss-h']");
  const candles = misses.getByRole("link", { name: /↗/ });
  expect(await candles.count()).toBeGreaterThanOrEqual(10);
  await expect(candles.first()).toHaveAttribute("href", /^https:\/\/data-api\.binance\.vision\//);

  // Live receipts: the timeline renders whatever the store holds.
  await expect(board.locator("section[aria-labelledby='bt-live-h'] ol li").first()).toBeVisible();
});

test("the board never overflows the page sideways", async ({ page }) => {
  await page.goto("/proof");
  await page.locator("section#backtest").scrollIntoViewIfNeeded();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("a market page shows how it moved through past releases, against its liquidation levels", async ({ page }) => {
  await page.goto("/markets/SOL");
  const moves = page.locator("section[aria-labelledby='moves-h']");
  await expect(moves).toContainText("How SOL moved through past releases", { timeout: 20_000 });
  await expect(moves.getByRole("radiogroup", { name: "Release type" })).toContainText("CPI");
  await expect(moves.getByRole("table").first()).toContainText("20x");
});
