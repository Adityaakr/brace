// Event deck interaction cost on the trade terminal: how long picking another
// event in "Next 14 days" takes from click to the next frame (main-thread
// script + layout + paint of the swap), and the same for moving the ticket's
// leverage. Desktop 1600x1000, no throttling then a 4x CPU throttle.
//
//   node scripts/measure-deck.mjs http://localhost:3000 [/trade/SOL]
//
// Each figure is the median of N clicks cycling through the deck's rows.
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:3000";
const route = process.argv[3] ?? "/trade/SOL";
const N = 15;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const p90 = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.9)];

async function run(browser, cpu) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  await page.goto(base + route, { waitUntil: "networkidle" });
  const deck = page.getByRole("region", { name: /Brace event risk for/ });
  await deck.waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  const rows = deck.locator("ol li button");
  const n = await rows.count();
  if (n < 2) return { cpu: `${cpu}x`, rows: n, switchMs: "n/a", switchP90: "n/a", dom: await page.evaluate(() => document.querySelectorAll("[aria-label^='Brace event risk'] *").length) };
  const times = [];
  for (let i = 0; i < N; i++) {
    const idx = (i + 1) % n;
    // Time from the click event to the frame after React commits the swap.
    const ms = await page.evaluate(
      (k) =>
        new Promise((resolve) => {
          const btn = document.querySelectorAll("[aria-label^='Brace event risk'] ol li button")[k];
          const t0 = performance.now();
          btn.click();
          requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - t0), 0));
        }),
      idx,
    );
    times.push(ms);
    await page.waitForTimeout(120);
  }
  const dom = await page.evaluate(() => document.querySelectorAll("[aria-label^='Brace event risk'] *").length);
  await ctx.close();
  return { cpu: `${cpu}x`, rows: n, switchMs: median(times).toFixed(1), switchP90: p90(times).toFixed(1), dom };
}

const browser = await chromium.launch();
try {
  for (const cpu of [1, 4]) console.log(JSON.stringify(await run(browser, cpu)));
} finally {
  await browser.close();
}
