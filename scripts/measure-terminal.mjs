// Steady-state cost of the trade terminal while Phoenix streams: WebSocket
// frames and bytes in, against main-thread script/layout work and long tasks,
// over a 30 s window after load. Desktop 1600x1000, no throttling (a laptop
// trader), then the same with a 4x CPU throttle (a mid-range phone CPU).
//
//   node scripts/measure-terminal.mjs http://localhost:3000 [/trade/SOL]
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:3000";
const route = process.argv[3] ?? "/trade/SOL";
const WINDOW_MS = 30_000;

async function run(browser, cpu) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Performance.enable");
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  let frames = 0;
  let bytes = 0;
  let counting = false;
  cdp.on("Network.webSocketFrameReceived", (e) => {
    if (!counting) return;
    frames++;
    bytes += e.response.payloadData.length;
  });
  await page.addInitScript(() => {
    window.__long = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__long.push(e.duration);
    }).observe({ type: "longtask", buffered: true });
  });
  await page.goto(base + route, { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);
  const m0 = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const long0 = await page.evaluate(() => window.__long.length);
  counting = true;
  await page.waitForTimeout(WINDOW_MS);
  counting = false;
  const m1 = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const longs = await page.evaluate((n) => window.__long.slice(n), long0);
  const heap = m1.JSHeapUsedSize / 1024 / 1024;
  await ctx.close();
  const s = WINDOW_MS / 1000;
  return {
    cpu: `${cpu}x`,
    framesPerSec: (frames / s).toFixed(1),
    kbPerSec: (bytes / 1024 / s).toFixed(1),
    scriptMsPerSec: (((m1.ScriptDuration - m0.ScriptDuration) * 1000) / s).toFixed(1),
    layoutsPerSec: ((m1.LayoutCount - m0.LayoutCount) / s).toFixed(1),
    styleRecalcsPerSec: ((m1.RecalcStyleCount - m0.RecalcStyleCount) / s).toFixed(1),
    longTasks: longs.length,
    worstTaskMs: longs.length ? Math.round(Math.max(...longs)) : 0,
    heapMb: heap.toFixed(1),
  };
}

const browser = await chromium.launch();
const rows = [await run(browser, 1), await run(browser, 4)];
await browser.close();
console.log("| CPU | WS frames/s | WS KB/s | Script ms/s | Layouts/s | Style recalcs/s | Long tasks (30 s) | Worst task | JS heap |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(`| ${r.cpu} | ${r.framesPerSec} | ${r.kbPerSec} | ${r.scriptMsPerSec} | ${r.layoutsPerSec} | ${r.styleRecalcsPerSec} | ${r.longTasks} | ${r.worstTaskMs} ms | ${r.heapMb} MB |`);
}
