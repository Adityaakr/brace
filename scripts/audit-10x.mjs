// Layout audit: each route at 1440, 1024 and 390, first fold as JPEG, plus
// horizontal overflow (the page wider than the window, and the widest
// offenders) and layout shift over 5 s after load (carousels, late data).
//
//   node scripts/audit-10x.mjs <baseUrl> <outDir> [route ...]
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const out = process.argv[3] ?? "docs/screens";
const ROUTES = process.argv.length > 4 ? process.argv.slice(4) : ["/", "/app", "/events", "/e/fed-2026-12-09", "/markets", "/markets/SOL", "/trade/SOL", "/predictions", "/portfolio", "/board", "/alerts", "/receipts", "/calibration"];
const WIDTHS = [1440, 1024, 390];
mkdirSync(out, { recursive: true });
const name = (r) => (r === "/" ? "landing" : r.slice(1).replace(/[^a-z0-9]+/gi, "-").toLowerCase());

const b = await chromium.launch();
const report = [];
for (const r of ROUTES) {
  for (const w of WIDTHS) {
    const phone = w < 500;
    const ctx = await b.newContext({ viewport: { width: w, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await p.addInitScript(() => {
      window.__cls = 0;
      window.__shifts = [];
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          if (e.hadRecentInput) continue;
          window.__cls += e.value;
          const n = (e.sources ?? [])[0]?.node;
          window.__shifts.push(`${e.value.toFixed(3)}@${Math.round(e.startTime)} ${n ? `${n.nodeName}.${String(n.className ?? "").slice(0, 50)}` : ""}`);
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    try {
      await p.goto(base + r, { waitUntil: "load", timeout: 120000 });
    } catch (e) {
      report.push(`${r} @${w}: load failed ${String(e).slice(0, 60)}`);
      await ctx.close();
      continue;
    }
    await p.waitForTimeout(5000);
    const res = await p.evaluate((vw) => {
      const over = [];
      for (const el of document.querySelectorAll("body *")) {
        const rc = el.getBoundingClientRect();
        if (rc.width === 0 || rc.height === 0) continue;
        if (rc.right > vw + 1 && getComputedStyle(el).position !== "fixed") {
          let clipped = false;
          for (let a = el.parentElement; a; a = a.parentElement) {
            const o = getComputedStyle(a).overflowX;
            if (o === "hidden" || o === "auto" || o === "scroll" || o === "clip") { clipped = true; break; }
          }
          if (!clipped) over.push(`${el.nodeName}.${String(el.className).slice(0, 40)} right=${Math.round(rc.right)}`);
        }
      }
      return { sw: document.documentElement.scrollWidth, cls: window.__cls, shifts: window.__shifts.slice(0, 4), over: over.slice(0, 4) };
    }, w);
    await p.screenshot({ path: `${out}/10x-${name(r)}-${w}.jpg`, type: "jpeg", quality: 70 });
    const flags = [];
    if (res.sw > w + 1) flags.push(`page ${res.sw}px wide`);
    if (res.over.length) flags.push(`overflow: ${res.over.join("; ")}`);
    if (res.cls > 0.01) flags.push(`CLS ${res.cls.toFixed(3)}: ${res.shifts.join("; ")}`);
    report.push(`${r} @${w}: ${flags.length ? flags.join(" | ") : "ok"}`);
    await ctx.close();
  }
}
await b.close();
console.log(report.join("\n"));
