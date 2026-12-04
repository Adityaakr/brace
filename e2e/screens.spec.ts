import { expect, test } from "@playwright/test";

// Every flow here stays off Phoenix (demo book, bad address, static events),
// so the suite is deterministic in CI.

test("an invalid address gets a clear error, not a crash", async ({ page }) => {
  const res = await page.request.get("/w/not-a-wallet");
  expect(res.status()).toBeLessThan(500);
  await page.goto("/w/not-a-wallet");
  await expect(page.getByRole("heading", { name: /isn't a wallet address/i })).toBeVisible();
});

test("event tabs switch the positions view without leaving the page", async ({ page }) => {
  await page.goto("/w/demo");
  const tabs = page.getByRole("navigation", { name: /choose event/i });
  await tabs.getByRole("link", { name: /Fed/ }).click();
  await expect(page).toHaveURL(/e=fed-2026-12-09/);
  await expect(page.getByRole("heading", { name: /through the Fed decision/ })).toBeVisible();
});

test("event, receipt and calibration pages render", async ({ page }) => {
  for (const [path, heading] of [
    ["/e/jobs-2026-12-04", /jobs report/i],
    ["/r/jobs-2026-12-04", /jobs report/i],
    ["/calibration", /does 10% mean 10%/i],
  ] as const) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(heading);
  }
});

test("the site is the template's dark theme, with no toggle", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: /theme/i })).toHaveCount(0);
});

test("unknown events show the not-found screen", async ({ page }) => {
  // Streamed (PPR) routes keep the 200 already sent; the body is the 404 UI with noindex.
  await page.goto("/e/not-an-event");
  await expect(page.getByRole("heading", { name: /nothing on the slate here/i })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).not.toHaveCount(0);
});
