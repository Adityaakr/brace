import { expect, test } from "@playwright/test";

// /predictions: the lead question with its leverage toggle, the reader panel, and the
// filterable list. Live venues; when none answers the page says so and these checks skip.
test.describe("predictions page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/predictions");
    await expect(page.getByText(/Questions live|aren.t answering right now/).first()).toBeVisible({ timeout: 30_000 });
    test.skip(!(await page.getByRole("heading", { name: "Also priced on other venues" }).count()), "no odds data venue answered");
    // The list streams after the lead: wait for it whole before counting rows.
    await expect(page.getByRole("radiogroup", { name: "Topic" })).toBeVisible({ timeout: 30_000 });
  });

  test("topic chips filter the list to their count, and search narrows it", async ({ page }) => {
    const list = page.locator("#questions ol > li");
    const all = await list.count();
    expect(all).toBeGreaterThan(0);
    const chips = page.getByRole("radiogroup", { name: "Topic" }).getByRole("radio");
    // The second chip is the first topic; its badge is its count.
    const chip = chips.nth(1);
    const n = Number(await chip.locator("span").last().innerText());
    await chip.click();
    await expect(chip).toHaveAttribute("aria-checked", "true");
    await expect(list).toHaveCount(n);
    await expect(page).toHaveURL(/[?&]topic=/);
    await chips.first().click();
    await expect(list).toHaveCount(all);

    await page.getByPlaceholder("Search questions").fill("zzzz-no-such-question");
    await expect(list).toHaveCount(0);
    await expect(page.getByText("No question matches")).toBeVisible();
  });

  test("a row opens into its venues and actions; sorting keeps every row", async ({ page }) => {
    const list = page.locator("#questions ol > li");
    const all = await list.count();
    const first = list.first();
    await first.locator("summary").click();
    await expect(first.getByRole("link", { name: /Odds data from/ })).toBeVisible();
    await page.getByLabel("Sort by").selectOption("volume");
    await expect(list).toHaveCount(all);
  });

  test("the lead card's leverage toggle switches the perps table", async ({ page }) => {
    const seg = page.getByRole("group", { name: "Liq odds at" });
    test.skip(!(await seg.count()), "the lead question moves no perps");
    const cell = page.locator('[role="cell"] [data-lev="20"]').first();
    await expect(cell).toBeHidden();
    await seg.getByLabel("20x").check();
    await expect(cell).toBeVisible();
  });
});

// World leads the page. With a World key: its live markets by World category, each tradeable on
// World; without one (CI), the board says so in words and shows no number.
test("World's markets lead the predictions page, or it says why not", async ({ page }) => {
  const status = (await (await page.request.get("/api/world/status")).json()) as { configured: boolean };
  await page.goto("/predictions");
  const board = page.getByTestId("world-board");
  await expect(board).toBeVisible({ timeout: 30_000 });
  await expect(board.getByRole("heading", { name: "World markets" })).toBeVisible();
  if (!status.configured) {
    await expect(board).toContainText(/World quotes are off|switched off/);
    await expect(board.getByRole("link", { name: /Open World/ })).toHaveAttribute("href", "https://world.xyz");
    return;
  }
  test.skip(!(await board.getByRole("radiogroup", { name: "World category" }).count()), "World answered with nothing quoted");
  const tabs = board.getByRole("radiogroup", { name: "World category" }).getByRole("radio");
  expect(await tabs.count()).toBeGreaterThan(0);
  const shown = board.locator("[data-cat] li:visible").filter({ has: page.getByRole("link", { name: /Trade on World/ }) });
  await expect(shown.first()).toBeVisible();
  // A second category switches the grid without a reload.
  if ((await tabs.count()) > 1) {
    const second = tabs.nth(1);
    const cat = await second.getAttribute("value");
    await second.check({ force: true });
    await expect(board.locator(`div[data-cat="${cat}"]`)).toBeVisible();
  }
  // World comes before the other venues' list on the page.
  const other = page.getByRole("heading", { name: "Also priced on other venues" });
  if (await other.count()) {
    const [wb, ob] = await Promise.all([board.boundingBox(), other.boundingBox()]);
    expect(wb!.y).toBeLessThan(ob!.y);
  }
});
