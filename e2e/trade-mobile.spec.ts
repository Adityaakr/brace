import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/*
 * The trade terminal on a phone: the page is the one thing that scrolls. A
 * swipe over the chart moves the page, the header and the tab bar tuck away
 * on a scroll down and come back on a scroll up, nothing stays hidden under
 * the bottom bars, and Brace AI sits in the page instead of floating over it.
 * Run signed out, and as a saved book (the read-only view of a wallet with a
 * position, mocked from lib/phoenix/__fixtures__/state-cross-sol.json).
 */
const STATE = readFileSync(join(process.cwd(), "lib/phoenix/__fixtures__/state-cross-sol.json"), "utf8");
const OWNER = (JSON.parse(STATE) as { authority: string }).authority;

/** A real touch swipe (Chromium's synthetic gesture), in CSS pixels; negative dy scrolls the page down. */
async function swipe(page: Page, x: number, y: number, dy: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.synthesizeScrollGesture", { x, y, yDistance: dy, gestureSourceType: "touch", speed: 1200 });
  await cdp.detach();
}
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

for (const who of ["signed out", "a saved book"] as const) {
  test(`trade on a phone scrolls as one page, ${who}`, async ({ page, isMobile, baseURL }) => {
    test.skip(!isMobile, "the phone layout");
    if (who === "a saved book") {
      await page.context().addCookies([{ name: "brace_book", value: OWNER, url: baseURL! }]);
      await page.route(/perp-api\.phoenix\.trade\/v1\/trader\/state\//, (r) =>
        r.fulfill({ status: 200, contentType: "application/json", body: STATE, headers: { "access-control-allow-origin": "*" } }),
      );
    }
    await page.goto("/trade/SOL");
    const chart = page.locator('[data-pane="chart"]');
    await expect(chart.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    const header = page.locator(".app-header");
    const vh = page.viewportSize()!.height;

    // A swipe that starts on the chart scrolls the page (the chart once kept every vertical drag).
    await chart.scrollIntoViewIfNeeded();
    const box = (await chart.boundingBox())!;
    const y0 = await scrollY(page);
    await swipe(page, Math.round(box.x + box.width / 2), Math.round(Math.min(box.y + box.height / 2, vh - 220)), -300);
    await expect.poll(() => scrollY(page)).toBeGreaterThan(y0 + 150);

    // Scrolling down tucks the header and the tab bar away: no top layer, only the Buy / Sell bar at the bottom.
    await expect.poll(() => header.evaluate((el) => Math.round(el.getBoundingClientRect().bottom))).toBeLessThanOrEqual(0);
    const solidHeader = await header.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(solidHeader).not.toMatch(/rgba?\(.*,\s*0?\.\d+\)|\/ 0?\.\d+\)/);

    // A swipe that starts on a sideways-scrolling row (the account tabs) scrolls the page too.
    const tabs = page.getByRole("tablist", { name: "Account activity" });
    await tabs.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const tb = (await tabs.boundingBox())!;
    const y1 = await scrollY(page);
    await swipe(page, Math.round(tb.x + tb.width / 2), Math.round(tb.y + tb.height / 2), -200);
    await expect.poll(() => scrollY(page)).toBeGreaterThan(y1 + 100);

    // Swipe on to the end: every swipe moves the page until the end, and the last panel clears the bottom bars.
    for (let i = 0; i < 12; i++) {
      const before = await scrollY(page);
      await swipe(page, 195, Math.round(vh * 0.6), -500);
      const after = await scrollY(page);
      if (after === before) break;
    }
    const atEnd = await page.evaluate(() => Math.ceil(window.scrollY + innerHeight) >= document.documentElement.scrollHeight - 2);
    expect(atEnd).toBe(true);
    const clearance = await page.evaluate(() => {
      const last = document.querySelector('[aria-label="Account"]') ?? document.querySelector('[aria-label="Your positions and orders"]');
      const bars = [...document.querySelectorAll("body *")].filter((el) => getComputedStyle(el).position === "fixed" && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().top > innerHeight / 2);
      const top = Math.min(...bars.map((b) => b.getBoundingClientRect().top), innerHeight);
      return top - last!.getBoundingClientRect().bottom;
    });
    expect(clearance).toBeGreaterThanOrEqual(0);

    // Any scroll up brings the header back.
    await swipe(page, 195, Math.round(vh * 0.4), 200);
    await expect.poll(() => header.evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(0);

    // Brace AI: never a floating button over the terminal; when the site has Brace AI on, it sits in the section row.
    const fabOn = (await page.locator(".ai-fab").count()) > 0;
    if (fabOn) {
      await expect(page.locator(".ai-fab")).toBeHidden();
      await expect(page.getByRole("navigation", { name: "Terminal sections" }).getByRole("button", { name: "Ask Brace AI" })).toBeVisible();
    }

    // The section switch and the ticket's controls are 44px thumb targets.
    const sections = page.getByRole("navigation", { name: "Terminal sections" });
    await sections.getByRole("button", { name: "Trade", exact: true }).click();
    const ticket = page.locator('[data-pane="trade"]');
    for (const [role, name] of [["radio", "Buy / Long"], ["radio", "Cross"], ["radio", "Isolated"], ["tab", "Market"], ["button", "25%"]] as const) {
      const h = (await ticket.getByRole(role, { name, exact: true }).first().boundingBox())?.height;
      expect(h, name).toBeGreaterThanOrEqual(44);
    }
  });
}

test("trade on a desktop keeps its header and layout", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop layout");
  await page.goto("/trade/SOL");
  await expect(page.getByRole("button", { name: /SOL-PERP/ })).toBeVisible();
  await page.mouse.wheel(0, 800);
  await page.waitForTimeout(400);
  // The desktop header never tucks away.
  expect(await page.locator(".app-header").evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  await expect(page.getByRole("navigation", { name: "Terminal sections" })).toBeHidden();
});
