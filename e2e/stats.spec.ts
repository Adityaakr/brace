import { expect, test } from "@playwright/test";

/*
 * Internal stats (docs/STATS.md): private by default. A production server with
 * no stats password and no session shows the sign-in, never the numbers; the
 * JSON refuses a request without a bearer; the beacon accepts a batch and
 * answers at once. The public /stats JSON is unchanged.
 */

test("the internal dashboard asks for a password and is not indexed", async ({ page }) => {
  const res = await page.goto("/stats/internal");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Brace internal stats" })).toBeVisible();
  await expect(page.locator("input[type=password][name=password]")).toBeVisible();
  await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
  await expect(page.getByText(/Submitted/)).toHaveCount(0);
});

test("a wrong password goes back to the sign-in with a message", async ({ page }) => {
  await page.goto("/stats/internal");
  await page.locator("input[name=password]").fill("not-the-password-0123456789");
  await page.locator("input[name=password]").press("Enter");
  await expect(page).toHaveURL(/\/stats\/internal\?error=/);
  await expect(page.getByText(/not right|No stats password|Too many/)).toBeVisible();
});

test("the stats JSON needs a bearer; the beacon answers 204; public /stats is unchanged", async ({ request }) => {
  for (const path of ["/api/admin/stats", "/api/admin/volume?since=2026-12-01"]) {
    expect((await request.get(path)).status(), path).toBe(401);
    expect((await request.get(path, { headers: { authorization: "Bearer wrong-token-0123456789" } })).status(), path).toBe(401);
  }
  const beacon = await request.post("/api/t", {
    data: { v: "e2e-visitor-0123456789", s: "e2e-session", e: [{ n: "pageview", p: "/" }] },
    headers: { "content-type": "text/plain" },
  });
  expect(beacon.status()).toBe(204);
  expect((await request.post("/api/t", { data: "not json", headers: { "content-type": "text/plain" } })).status()).toBe(400);
  // A sign-and-send report with a forged tag is refused before any chain read.
  const forged = await request.post("/api/trade/record", { data: { signature: "5".repeat(88), record: "forged.tag" } });
  expect(forged.status()).toBe(403);
  const pub = await request.get("/stats");
  expect(pub.status()).toBe(200);
  expect(await pub.json()).toMatchObject({ phoenixOrders: expect.any(Number) });
});
