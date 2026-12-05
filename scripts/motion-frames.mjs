#!/usr/bin/env node
/**
 * Mid-animation frames of the motion layer, desktop (1440) and phone (390),
 * for docs/screens: what a static, reduced-motion screenshot cannot show.
 *
 *   node scripts/motion-frames.mjs [baseUrl] [outDir]
 *
 * Each frame is taken a fixed time into its animation, so a rerun lands on
 * about the same moment. JPEG q70, like scripts/screens.mjs.
 */
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:3000";
const out = process.argv[3] ?? "docs/screens";
const VIEWPORTS = [
  ["desktop", { viewport: { width: 1440, height: 900 } }],
  ["phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
];
const shot = (page, name, vp, clip) => page.screenshot({ path: `${out}/motion-${name}-${vp}.jpg`, type: "jpeg", quality: 70, ...(clip ? { clip } : {}) });

/** Scroll so `sel` sits with its top `frac` of the way up from the bottom of the viewport. */
async function scrollTo(page, sel, frac) {
  await page.locator(sel).first().evaluate((el, f) => {
    const top = el.getBoundingClientRect().top + scrollY;
    scrollTo(0, top - innerHeight * (1 - f));
  }, frac);
}

const browser = await chromium.launch();
for (const [vp, opts] of VIEWPORTS) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();

  // Hero dashboard figures rolling in on first paint.
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.locator('.tk[data-on="load"]').first().waitFor();
  await page.waitForTimeout(vp === "phone" ? 700 : 900);
  await page.locator('.tk[data-on="load"]').first().evaluate((el) => el.closest("a")?.parentElement?.scrollIntoView({ block: "center" }));
  await shot(page, "hero-odometer", vp);

  // A card grid filling in card by card as it scrolls up.
  await page.waitForLoadState("networkidle");
  // Scroll-linked, so the frame holds still: the grid's first row is just
  // entering, mid-reveal. The wait lets the fixed header repaint after the jump.
  await scrollTo(page, ".stagger", 0.15);
  await page.waitForTimeout(1200);
  await shot(page, "landing-stagger", vp);

  // The markets strip rolling as it scrolls in.
  await page.goto(base + "/markets", { waitUntil: "networkidle" });
  await page.locator("dl:has(.tk)").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(350);
  await shot(page, "markets-odometer", vp);

  // A route change: the new page settling in.
  await page.goto(base + "/markets", { waitUntil: "networkidle" });
  const nav = page.getByRole("navigation", { name: "Sections" }).first();
  await nav.getByRole("link", { name: "Events", exact: true }).click();
  await page.waitForURL(/\/events/);
  await page.waitForTimeout(200);
  await shot(page, "route-change", vp);

  await ctx.close();
}
await browser.close();
