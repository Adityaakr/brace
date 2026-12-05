// Motion budget: what the motion layer costs a page after it loads. Run
// against `next build && next start`, next to scripts/measure-ui.mjs (bytes, LCP).
//
//   node scripts/measure-motion.mjs http://localhost:3000 [route ...]
//
// For each route, on a 1440x900 desktop and a 390x844 phone with a 4x CPU throttle:
//   CLS    layout shift over the load plus a slow scroll to the bottom and back
//   INP    the slowest interaction (event timing) over up to three in-page
//          clicks: <details> summaries, segmented controls, tab buttons
//   jank   frames over 50 ms (long animation frames) during the scroll, and
//          the share of rAF frames that missed 2 vsyncs (> 34 ms)
//   anim   CSS animations and transitions running at the end of the scroll:
//          time-based ones (a loop that never stops shows here) and
//          scroll-linked ones (view() timelines, idle unless the page scrolls)
// Each figure is the median of RUNS loads (default 3).
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:3000";
const ROUTES = process.argv.length > 3 ? process.argv.slice(3) : ["/", "/app", "/predictions", "/events", "/markets", "/trade/SOL"];
const RUNS = Number(process.env.RUNS ?? 3);
const PROFILES = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, cpu: 1, mobile: false },
  { name: "phone", viewport: { width: 390, height: 844 }, cpu: 4, mobile: true },
];
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function run(browser, url, p) {
  const ctx = await browser.newContext({ viewport: p.viewport, isMobile: p.mobile, hasTouch: p.mobile, deviceScaleFactor: p.mobile ? 3 : 1 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: p.cpu });
  await page.addInitScript(() => {
    const w = window;
    w.__m = { cls: 0, inp: 0, loaf: 0, frames: 0, slow: 0, counting: false };
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) w.__m.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.interactionId) w.__m.inp = Math.max(w.__m.inp, e.duration);
    }).observe({ type: "event", buffered: true, durationThreshold: 16 });
    try {
      new PerformanceObserver((l) => {
        if (w.__m.counting) for (const e of l.getEntries()) if (e.duration > 50) w.__m.loaf++;
      }).observe({ type: "long-animation-frame" });
    } catch {}
    let last = 0;
    const tick = (t) => {
      if (w.__m.counting && last) {
        w.__m.frames++;
        if (t - last > 34) w.__m.slow++;
      }
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(url, { waitUntil: "networkidle", timeout: 120000 });
  await page.waitForTimeout(800);
  await page.evaluate(() => (window.__m.counting = true));
  // A slow scroll to the bottom and back, in wheel-sized steps.
  await page.evaluate(async () => {
    const step = Math.round(innerHeight * 0.6);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      scrollTo(0, y);
      await sleep(120);
    }
    for (let y = document.documentElement.scrollHeight; y > 0; y -= step * 2) {
      scrollTo(0, y);
      await sleep(80);
    }
    scrollTo(0, 0);
    await sleep(300);
  });
  // Time-based animations still running after the scroll (loops, mostly), and
  // scroll-linked ones, which only do work while the page scrolls.
  const [anim, scroll] = await page.evaluate(() => {
    const run = document.getAnimations().filter((a) => a.playState === "running");
    const linked = run.filter((a) => a.timeline && a.timeline !== document.timeline).length;
    return [run.length - linked, linked];
  });
  await page.evaluate(() => (window.__m.counting = false));
  const targets = page.locator("main details > summary, main .seg > button, main [role=tab]");
  const n = Math.min(await targets.count(), 3);
  for (let i = 0; i < n; i++) {
    const t = targets.nth(i);
    if (!(await t.isVisible())) continue;
    await t.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await t.click({ timeout: 5000, force: true }).catch(() => {});
    await page.waitForTimeout(400);
  }
  const m = await page.evaluate(() => window.__m);
  await ctx.close();
  return { cls: m.cls, inp: m.inp, loaf: m.loaf, slowPct: m.frames ? (100 * m.slow) / m.frames : 0, anim, scroll, clicks: n };
}

const browser = await chromium.launch();
console.log("| Route | Profile | CLS | INP (clicks) | Long frames in scroll | Slow rAF frames | Running animations (time / scroll-linked) |");
console.log("|---|---|---|---|---|---|---|");
for (const route of ROUTES) {
  for (const p of PROFILES) {
    const rs = [];
    for (let i = 0; i < RUNS; i++) rs.push(await run(browser, base + route, p));
    const med = (k) => median(rs.map((r) => r[k]));
    console.log(
      `| \`${route}\` | ${p.name} | ${med("cls").toFixed(3)} | ${Math.round(med("inp"))} ms (${rs[0].clicks}) | ${med("loaf")} | ${med("slowPct").toFixed(1)}% | ${med("anim")} / ${med("scroll")} |`,
    );
  }
}
await browser.close();
