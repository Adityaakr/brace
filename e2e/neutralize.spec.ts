import { expect, test } from "@playwright/test";

test("demo position opens a Neutralize ticket that reprices locally", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/w/demo");
  await page.getByRole("link", { name: /^Neutralize for/ }).first().click();
  await expect(page).toHaveURL(/\/w\/demo\/n\/[A-Z]+-\d+\?e=/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  // Timeout is the default play: cost, odds after, worst case, and the cut/restore legs.
  await expect(page.getByRole("tab", { name: /Timeout/ })).toHaveAttribute("aria-selected", "true");
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByText("Liq odds after")).toBeVisible();
  await expect(panel.getByRole("list", { name: "Steps" }).getByRole("listitem")).toHaveCount(2);
  const cost = await panel.locator("dd").first().textContent();

  // Cutting deeper costs more; the ticket reprices without a round trip.
  await panel.getByRole("button", { name: "2x", exact: true }).click();
  await expect(panel.locator("dd").first()).not.toHaveText(cost ?? "");

  // Demo book: nothing to sign.
  await expect(panel.getByText(/Demo book/)).toBeVisible();

  // Hedge asks brace-markets for a live quote and renders either a quote or a reason.
  await page.getByRole("tab", { name: /Hedge/ }).click();
  await expect(page.getByRole("tabpanel").getByText(/Quoting live depth|No live quote|Quote only|Demo book|venue|contract/i).first()).toBeVisible();

  expect(errors).toEqual([]);
});

test("header shows a wallet connect button", async ({ page }) => {
  await page.goto("/w/demo");
  await expect(page.getByRole("banner").getByRole("button", { name: /connect/i })).toBeVisible();
});
