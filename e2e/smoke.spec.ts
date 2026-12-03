import { expect, test } from "@playwright/test";

test("landing page renders the address form", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Brace/i);
  await expect(page.getByRole("textbox", { name: /wallet address/i })).toBeVisible();
});
