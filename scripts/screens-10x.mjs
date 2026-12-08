// The 10x "after" screens: Brace AI's panel opened on an event (desktop and
// phone), the trade chart's release tags, and the /app hero at three widths.
//
//   node scripts/screens-10x.mjs <baseUrl> [outDir]
import { chromium } from "@playwright/test";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const out = process.argv[3] ?? "docs/screens";
const b = await chromium.launch();
const ctxFor = (w) => {
  const phone = w < 500;
  return b.newContext({ viewport: { width: w, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, reducedMotion: "reduce" });
};

for (const w of [1440, 390]) {
  const ctx = await ctxFor(w);
  const p = await ctx.newPage();
  await p.goto(`${base}/e/fed-2026-12-09`, { waitUntil: "load" });
  await p.waitForTimeout(1500);
  const slot = p.locator('button[data-ask-brace="event"]:visible').first();
  const ask = (await slot.count()) ? slot : p.getByRole("button", { name: /Ask (Brace )?AI/ }).first();
  if (await ask.count()) {
    await ask.click();
    const panel = p.getByRole("dialog", { name: "Brace AI" });
    await panel.waitFor({ state: "visible" });
    await p.waitForTimeout(600);
    await p.screenshot({ path: `${out}/10x-after-ai-panel-${w}.jpg`, type: "jpeg", quality: 75 });
    await panel.locator("svg").first().screenshot({ path: `${out}/10x-after-ai-icon.jpg`, type: "jpeg", quality: 85 }).catch(() => {});
  } else console.log("Brace AI is off on", base);
  await ctx.close();
}

{
  const ctx = await ctxFor(1440);
  const p = await ctx.newPage();
  await p.goto(`${base}/trade/SOL`, { waitUntil: "load" });
  await p.waitForTimeout(3000);
  const chart = p.locator('section[class*="chartPanel"]').first();
  await chart.screenshot({ path: `${out}/10x-after-chart-tags.jpg`, type: "jpeg", quality: 75 });
  await ctx.close();
}

for (const w of [1440, 1100, 1024, 390]) {
  const ctx = await ctxFor(w);
  const p = await ctx.newPage();
  await p.goto(`${base}/app`, { waitUntil: "load" });
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${out}/10x-after-app-hero-${w}.jpg`, type: "jpeg", quality: 70 });
  await ctx.close();
}
await b.close();
