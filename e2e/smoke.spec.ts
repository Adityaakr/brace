import { expect, test } from "@playwright/test";

test("home leads with the next high-impact events and a way in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Brace/i);
  await expect(page.getByRole("region", { name: "Next high-impact events" })).toBeVisible();
  // Signed out: no demo book anywhere, a sign-in (or connect) call to action instead.
  await expect(page.getByText(/demo book|sample positions/i)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /every position against every event/i })).toBeVisible();
});
