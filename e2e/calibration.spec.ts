import { expect, test } from "@playwright/test";

// /calibration's backtest renders from committed data (docs/calibration), so
// everything above the live record is deterministic; the live record reads
// receipts and only has to render.

test("the accuracy page shows the backtest's reliability, baselines, slices, latest releases and weak spots", async ({ page }) => {
  const res = await page.goto("/calibration");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Accuracy");

  // Sample sizes first: quotes, releases, markets.
  const stats = page.locator("dl.stats").first();
  await expect(stats).toContainText("Release-window quotes");
  await expect(stats).toContainText("Releases");
  await expect(stats).toContainText("Markets");

  // The reliability diagram is a labelled server SVG with its table beside it.
  const rel = page.locator("section#reliability");
  await expect(rel.getByRole("img", { name: /reliability diagram/i })).toBeVisible();
  await expect(rel.locator("circle").first()).toBeAttached();
  await expect(rel.getByRole("table")).toContainText("n=");

  // Baselines, per-event and out-of-sample slices, leverage and markets.
  await expect(page.locator("section#baselines").getByRole("table")).toContainText("Same market and leverage");
  const kinds = page.getByRole("table", { name: /by release type/i });
  for (const k of ["CPI", "Jobs", "Fed"]) await expect(kinds).toContainText(k);
  await expect(page.getByRole("table", { name: /PCE, GDP and PPI/i })).toContainText("PPI");
  await expect(page.getByRole("table", { name: /by period/i })).toContainText("Out of sample");
  const lev = page.locator("section#leverage table");
  for (const l of ["5x", "10x", "20x"]) await expect(lev).toContainText(l);
  await expect(page.locator("section#markets table").first()).toContainText("BTC");

  // Latest releases link the public candles each quote was checked on. The
  // table streams in with the live record (it links live receipts), so wait.
  const latest = page.locator("section#latest");
  const candles = latest.getByRole("link", { name: "Candles" });
  await expect(candles.first()).toBeVisible();
  expect(await candles.count()).toBeGreaterThan(3);
  await expect(candles.first()).toHaveAttribute("href", /^https:\/\/(data-api\.binance\.vision|perp-api\.phoenix\.trade)\//);

  // Weak spots are read off the data, and the gaps say why.
  const weak = page.locator("section#weak");
  await expect(weak).toContainText("Where the model is weak");
  await expect(weak).toContainText("Token unlocks");

  // Nothing overflows the viewport sideways (tables scroll inside their own box).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
