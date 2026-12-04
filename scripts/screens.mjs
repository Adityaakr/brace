#!/usr/bin/env node
/**
 * Full-page screenshots of every product route, desktop (1440) and phone
 * (390), with reduced motion so every section is visible.
 *
 *   node scripts/screens.mjs [baseUrl] [outDir] [name...]
 *
 * Defaults: http://localhost:3000 and docs/screens. JPEG q70 keeps the folder
 * light. Name filters limit the run (e.g. `home market-sol`).
 * BOOK=<address> saves that wallet as the device's book first (the
 * `brace_book` cookie) and names the files `<page>-mine-<viewport>.jpg`.
 */
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:3000";
const out = process.argv[3] ?? "docs/screens";
const only = new Set(process.argv.slice(4));

// A live Phoenix wallet with open positions: public data, viewed read-only.
const WALLET = "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";

export const ROUTES = [
  ["home", "/"],
  ["app", "/app"],
  ["events", "/events"],
  ["event", "/e/fed-2026-12-09"],
  ["markets", "/markets"],
  ["market-sol", "/markets/SOL"],
  ["trade-sol", "/trade/SOL"],
  ["trade-nvda", "/trade/NVDA"],
  ["portfolio", "/portfolio"],
  ["wallet", `/w/${WALLET}`],
  ["wallet-risk", `/w/${WALLET}?tab=risk`],
  ["wallet-trades", `/w/${WALLET}?tab=trades`],
  ["board", "/board"],
  ["predictions", "/predictions"],
  ["predictions-kalshi", "/markets/predictions"],
  ["receipts", "/receipts"],
  ["receipt", "/r/jobs-2026-12-04"],
  ["accuracy", "/calibration"],
  ["alerts", "/alerts"],
  ["terms", "/terms"],
  ["not-found", "/nothing-here"],
];
const VIEWPORTS = [
  ["desktop", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }],
  ["phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
];

const browser = await chromium.launch();
for (const [vp, opts] of VIEWPORTS) {
  const ctx = await browser.newContext({ ...opts, reducedMotion: "reduce", colorScheme: "dark" });
  const book = process.env.BOOK;
  if (book) await ctx.addCookies([{ name: "brace_book", value: book, url: base }]);
  const page = await ctx.newPage();
  for (const [name, path] of ROUTES) {
    if (only.size && !only.has(name)) continue;
    const res = await page.goto(base + path, { waitUntil: "networkidle", timeout: 60_000 }).catch(() => null);
    if (!res || (res.status() >= 400 && name !== "not-found")) {
      console.log(`skip ${name} (${res?.status() ?? "no response"})`);
      continue;
    }
    // Scroll through once so lazy images (the landing's terminal shot) load.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += 700) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 60));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(400);
    const file = `${out}/${name}${process.env.BOOK ? "-mine" : ""}-${vp}.jpg`;
    await page.screenshot({ path: file, fullPage: true, type: "jpeg", quality: vp === "phone" ? 60 : 70 });
    console.log(file);
  }
  await ctx.close();
}
await browser.close();
