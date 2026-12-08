import { expect, test } from "@playwright/test";

// A live Phoenix wallet with open positions (public data, read-only).
const WALLET = "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";

test("a live position opens a Neutralize ticket and switches plays", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/w/${WALLET}?tab=risk`);
  const cell = page.locator(`a[href*="/w/${WALLET}/n/"]`).first();
  test.skip((await cell.count()) === 0, "the reference wallet holds no position an upcoming release moves");
  await cell.click();
  await expect(page).toHaveURL(/\/n\/[A-Z0-9]+-\d+\?e=/);
  // The ticket streams in after a live Phoenix read: give it the cold budget the other live tests use.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });

  // The recommended play opens first, with its before → after table and the action bar.
  await expect(page.getByRole("tab", { selected: true })).toHaveCount(1);
  await expect(page.getByRole("tab", { name: /Recommended/ })).toHaveCount(1);
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("table", { name: /Before and after/ })).toBeVisible();
  await expect(page.getByTestId("nz-action-bar")).toBeVisible();
  // The cut size and its steps depend on the live position's leverage, so they are
  // covered by lib/trade's unit tests; here the ticket must open, price and switch plays.

  // Hedge asks for a live quote (World for the Fed and the hourly rounds, brace-markets otherwise)
  // and renders either a quote or a reason. Only visible text counts: the basis-risk notes are collapsed.
  await page.getByRole("tab", { name: /Hedge/ }).click();
  await expect(
    page
      .getByRole("tabpanel")
      .getByText(/Quoting World|World quotes are off|World quotes unavailable|on World|Quoting live depth|No live quote|Quote only|Demo book|venue|contract/i)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();

  expect(errors).toEqual([]);
});

test("header offers sign-in (or a wallet connect without Privy)", async ({ page }) => {
  await page.goto("/portfolio");
  await expect(page.getByRole("banner").getByRole("button", { name: /sign in|connect/i })).toBeVisible();
});
