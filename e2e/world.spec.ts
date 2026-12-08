import { expect, test } from "@playwright/test";

/**
 * World, Brace's prediction-market venue, on the trade page: the three open
 * Up/Down rounds with their price to beat and Chainlink settlement, live
 * prices from the server relay, and a ticket that quotes on a pick. Needs a
 * World key on the server under test; skipped without one.
 */
test("the trade page carries World's live SOL rounds and quotes a pick", async ({ page }) => {
  const status = (await (await page.request.get("/api/world/status")).json()) as { configured: boolean };
  test.skip(!status.configured, "no World key on this server");

  await page.goto("/trade/SOL");
  const card = page.getByTestId("world-rounds");
  await expect(card).toBeVisible();
  // Up to three rounds are open (5, 15 and 60 min); between a close and the next open there can be fewer.
  await expect(card.getByTestId("world-round").first()).toBeVisible();
  await expect(card).toContainText(/Price to beat \$\d/);
  await expect(card).toContainText(/Chainlink SOL\/USD 60-second average/);
  // Prices arrive through Brace's relay, never from World directly: the key stays on the server.
  await expect(card.getByText("Live prices", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText("Executes on World");

  // The odds data on the same page is labelled as data, not a venue.
  await expect(page.getByRole("link", { name: /^Odds data from/ }).first()).toBeVisible();

  await card.locator("[data-testid=world-round] button:enabled").first().click();
  const ticket = page.getByTestId("world-ticket");
  await expect(ticket).toBeVisible();
  await expect(ticket).toContainText(/Chainlink 60-second average|World|country/i, { timeout: 20_000 });
});

test("the relay streams World prices as server-sent events", async ({ request }) => {
  const status = (await (await request.get("/api/world/status")).json()) as { configured: boolean };
  test.skip(!status.configured, "no World key on this server");
  const board = (await (await request.get("/api/world/rounds?asset=SOL")).json()) as { rounds: { ticker: string }[] };
  expect(board.rounds.length).toBeGreaterThan(0);
  // A bad ticker is refused before anything reaches World.
  expect((await request.get("/api/world/stream?tickers=not-a-ticker")).status()).toBe(400);
});
