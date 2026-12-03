import { expect, test } from "@playwright/test";

// Every flow here stays off Phoenix (demo book, bad address, static events),
// so the suite is deterministic in CI.

test("pasting the demo flows from landing to the demo book", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /demo/i }).first().click();
  await expect(page).toHaveURL(/\/w\/demo/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Demo wallet/);
  await expect(page.getByText(/liq odds through/).first()).toBeVisible();
  await expect(page.getByRole("article", { name: /SOL long/ })).toBeVisible();
});

test("an invalid address gets a clear error, not a crash", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: /wallet address/i }).fill("not-a-wallet");
  await page.getByRole("button", { name: /check odds/i }).click();
  // The form refuses client-side, or the page explains: either way, no 500.
  const alert = page.getByRole("alert");
  await expect(alert.first()).toBeVisible();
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

test("theme toggle switches and persists", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  const before = await html.getAttribute("data-theme");
  await page.getByRole("button", { name: /theme/i }).click();
  const after = await html.getAttribute("data-theme");
  expect(after).not.toBe(before);
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", after!);
});

test("unknown events show the not-found screen", async ({ page }) => {
  // Streamed (PPR) routes keep the 200 already sent; the body is the 404 UI with noindex.
  await page.goto("/e/not-an-event");
  await expect(page.getByRole("heading", { name: /nothing on the slate here/i })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).not.toHaveCount(0);
});
