// Load-time and stability budget for the pages a visitor opens first:
// server time (TTFB), LCP, CLS and bytes, on a desktop and on a throttled
// phone. Run against the live deploy or `next build && next start`.
//
//   node scripts/measure-10x.mjs https://brace-beta.vercel.app [route ...]
//   RUNS=3 node scripts/measure-10x.mjs http://localhost:3000
//
// TTFB is the median of RUNS cold document fetches (no cache). LCP and CLS are
// medians of RUNS cold page loads: desktop is 1440x900 unthrottled; phone is
// 390x844 at about 1.6 Mbps down, 150 ms latency and a 4x CPU throttle. CLS
// counts every shift without recent input for 4 s after load, so a carousel or
// late data that moves the page shows up here. Bytes are as sent (gzip).
import { chromium } from "@playwright/test";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const ROUTES = process.argv.length > 3 ? process.argv.slice(3) : ["/", "/app", "/events", "/e/fed-2026-12-09", "/trade/SOL", "/predictions"];
const RUNS = Number(process.env.RUNS ?? 3);
const PHONE_NET = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
const ms = (n) => (n == null || Number.isNaN(n) ? "–" : `${Math.round(n)} ms`);

async function ttfb(url) {
  const t = performance.now();
  const res = await fetch(url, { headers: { "cache-control": "no-cache" } });
  const first = performance.now() - t;
  await res.arrayBuffer();
  return { first, status: res.status, cache: res.headers.get("x-vercel-cache") ?? "" };
}

async function load(browser, url, phone) {
  const ctx = await browser.newContext(
    phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } },
  );
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (phone) {
    await cdp.send("Network.emulateNetworkConditions", PHONE_NET);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  const types = new Map();
  const bytes = { js: 0, total: 0 };
  cdp.on("Network.responseReceived", (e) => types.set(e.requestId, e.type));
  cdp.on("Network.loadingFinished", (e) => {
    bytes.total += e.encodedDataLength;
    if (types.get(e.requestId) === "Script") bytes.js += e.encodedDataLength;
  });
  await page.addInitScript(() => {
    window.__lcp = 0;
    window.__cls = 0;
    window.__shifts = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (e.hadRecentInput) continue;
        window.__cls += e.value;
        const src = (e.sources ?? [])[0]?.node;
        window.__shifts.push({ v: +e.value.toFixed(4), at: Math.round(e.startTime), el: src ? `${src.nodeName}.${String(src.className ?? "").slice(0, 60)}` : "" });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  const t = performance.now();
  try {
    await page.goto(url, { waitUntil: "load", timeout: 120000 });
  } catch (err) {
    await ctx.close();
    return { error: String(err).slice(0, 80) };
  }
  const loadMs = performance.now() - t;
  await page.waitForTimeout(4000);
  const out = await page.evaluate(() => ({ lcp: window.__lcp, cls: window.__cls, shifts: window.__shifts }));
  await ctx.close();
  return { ...out, loadMs, ...bytes };
}

const browser = await chromium.launch();
const rows = [];
const shiftLog = [];
for (const route of ROUTES) {
  const url = base + route;
  const t = [];
  let status = 0;
  let cache = "";
  for (let i = 0; i < RUNS; i++) {
    const r = await ttfb(url).catch(() => ({ first: NaN, status: 0, cache: "" }));
    t.push(r.first);
    status = r.status;
    cache = r.cache;
  }
  for (const phone of [false, true]) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await load(browser, url, phone));
    const ok = runs.filter((r) => !r.error);
    const pick = (k) => (ok.length ? median(ok.map((r) => r[k])) : NaN);
    rows.push({
      route,
      device: phone ? "phone" : "desktop",
      status,
      cache,
      ttfb: median(t),
      lcp: pick("lcp"),
      cls: pick("cls"),
      load: pick("loadMs"),
      js: pick("js"),
      total: pick("total"),
      errors: runs.length - ok.length,
    });
    const worst = ok.sort((a, b) => b.cls - a.cls)[0];
    if (worst && worst.cls > 0.01) shiftLog.push({ route, device: phone ? "phone" : "desktop", shifts: worst.shifts.filter((s) => s.v > 0.002).slice(0, 6) });
  }
}
await browser.close();

console.log(`Measured ${new Date().toISOString()} against ${base}, ${RUNS} runs each (medians)\n`);
console.log("| Route | Device | TTFB | LCP | CLS | Load | JS | All bytes |");
console.log("|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(
    `| \`${r.route}\` | ${r.device} | ${ms(r.ttfb)}${r.cache ? ` (${r.cache})` : ""} | ${ms(r.lcp)} | ${Number.isNaN(r.cls) ? "–" : r.cls.toFixed(3)} | ${ms(r.load)} | ${Number.isNaN(r.js) ? "–" : kb(r.js)} | ${Number.isNaN(r.total) ? "–" : kb(r.total)}${r.errors ? ` (${r.errors} failed)` : ""} |`,
  );
}
if (shiftLog.length) {
  console.log("\nLargest shifts (worst run):");
  for (const s of shiftLog) console.log(`- ${s.route} ${s.device}: ${s.shifts.map((x) => `${x.v}@${x.at}ms ${x.el}`).join("; ")}`);
}
