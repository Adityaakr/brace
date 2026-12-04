import { expect, test } from "@playwright/test";

test("the landing explains Brace on live data and leads into the app", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Trade Perps With Every Event Priced In/i);
  // The exchange chrome is hidden; the landing has its own header with one way in.
  // Section anchors show from tablet width up; phones get the one button.
  if (!isMobile) await expect(page.getByRole("navigation", { name: "On this page" })).toBeVisible();
  for (const id of ["markets", "events", "how", "odds", "security", "sources", "proof", "roadmap", "faq"]) {
    await expect(page.locator(`section#${id}`), id).toBeAttached();
  }
  // The leverage explainer is live and interactive.
  const slider = page.getByRole("slider", { name: "Leverage" });
  await slider.scrollIntoViewIfNeeded();
  const before = await page.locator("#odds dd").nth(0).textContent();
  await slider.focus();
  await page.keyboard.press("End");
  await expect(page.locator("#odds dd").nth(0)).not.toHaveText(before ?? "");
  await expect(page.getByText(/demo book|sample positions/i)).toHaveCount(0);
  await page.getByRole("link", { name: /Open the app/ }).first().click();
  await expect(page).toHaveURL(/\/app$/);
});

test("the app home leads with the next high-impact events and a way in", async ({ page }) => {
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Brace/i);
  await expect(page.getByRole("region", { name: "Next high-impact events" })).toBeVisible();
  // Signed out: no demo book anywhere, a sign-in (or connect) call to action instead.
  await expect(page.getByText(/demo book|sample positions/i)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /every position against every event/i })).toBeVisible();
});
