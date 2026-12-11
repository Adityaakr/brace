import { expect, test } from "@playwright/test";

// Every flow here stays off Phoenix (demo book, bad address, static events),
// so the suite is deterministic in CI.

test("an invalid address gets a clear error, not a crash", async ({ page }) => {
  const res = await page.request.get("/w/not-a-wallet");
  expect(res.status()).toBeLessThan(500);
  await page.goto("/w/not-a-wallet");
  await expect(page.getByRole("heading", { name: /not a Solana address/i })).toBeVisible();
});

test("event, receipt and calibration pages render", async ({ page }) => {
  for (const [path, heading] of [
    ["/e/jobs-2026-12-04", /jobs report/i],
    ["/r/jobs-2026-12-04", /jobs report/i],
    ["/calibration", /accuracy/i],
  ] as const) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(heading);
  }
});

test("a dark system gets the dark theme, with a toggle in the header", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: /light and dark theme/i })).toHaveCount(1);
});

test("unknown events show the not-found screen", async ({ page }) => {
  // Streamed (PPR) routes keep the 200 already sent; the body is the 404 UI with noindex.
  await page.goto("/e/not-an-event");
  await expect(page.getByRole("heading", { name: /nothing on the slate here/i })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).not.toHaveCount(0);
});
