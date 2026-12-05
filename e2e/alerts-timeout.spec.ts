import { expect, test } from "@playwright/test";

// "Alert me before it" carries the release into the alerts page, and a Timeout
// restore link with a bad token says so instead of opening a ticket.

test("Alert me before it opens /alerts with that release prefilled", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/alerts");
  // The next release on the slate, from the "When you would hear from Brace" list.
  const first = page.getByRole("region", { name: "When you would hear from Brace" }).getByRole("link").filter({ hasText: /\w/ }).nth(1);
  const href = await first.getAttribute("href");
  expect(href).toMatch(/^\/e\//);
  await page.goto(href!);
  const alert = page.getByRole("link", { name: "Alert me before it" });
  await expect(alert).toHaveAttribute("href", `/alerts?e=${href!.slice(3)}`);
  await alert.click();
  await expect(page).toHaveURL(/\/alerts\?e=/);
  // No book on a fresh browser: the sign-in card names the release.
  await expect(page.getByRole("heading", { name: /^Sign in to get an alert before / })).toBeVisible();
});

test("a restore link with a bad token explains itself", async ({ page }) => {
  const res = await page.goto("/w/4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T/restore/0mxae5zo1bd743adccec7?t=nope");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "This restore link doesn't open" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open your book" })).toHaveAttribute("href", "/w/4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T#positions");
});
