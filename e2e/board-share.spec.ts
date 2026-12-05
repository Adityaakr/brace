import { expect, test } from "@playwright/test";

// "Share the board": the link it copies opens the board, and the image it
// unfurls to (and offers as a file) is a real PNG.

test("the board's share image is a PNG the page points at", async ({ page, request }) => {
  await page.goto("/board");
  const og = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(og).toMatch(/^https?:\/\/[^/]+\/board\/opengraph-image/);
  const img = await request.get(new URL(og!).pathname + new URL(og!).search);
  expect(img.status()).toBe(200);
  expect(img.headers()["content-type"]).toBe("image/png");
  expect((await img.body()).length).toBeGreaterThan(10_000);
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");

  const file = page.getByTestId("board-image");
  await expect(file).toHaveAttribute("href", "/board/opengraph-image");
  await expect(file).toHaveAttribute("download", "brace-board.png");
});

test("Share the board copies a link that opens the board", async ({ page, context }, info) => {
  test.skip(info.project.name === "mobile", "phones get the native share sheet");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/board?utm_source=x#snaps-h");
  await page.getByRole("button", { name: "Share the board" }).click();
  await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(copied).pathname).toBe("/board");
  expect(new URL(copied).search).toBe("");
  const res = await page.goto(copied.replace(/^https?:\/\/[^/]+/, ""));
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Liquidation board");
});
