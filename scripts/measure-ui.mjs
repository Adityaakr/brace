// Route budget for the UI: HTML, client JS, CSS and font bytes as transferred,
// and LCP on a throttled phone. Run against `next build && next start`.
//
//   node scripts/measure-ui.mjs http://localhost:3000 [route ...]
//   BOOK=<address> node scripts/measure-ui.mjs …   (signed-in pages: saves that wallet as the book)
//
// Bytes come from the Chrome DevTools Protocol (encodedDataLength, so gzip as
// sent). LCP is the median of three cold loads on a 390x844 phone with about
// 1.6 Mbps down, 150 ms latency and a 4x CPU throttle. Server time is the
// median of five warm fetches of the HTML.
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:3000";
const ROUTES = process.argv.length > 3
  ? process.argv.slice(3)
  : ["/", "/today", "/events", "/e/jobs-2026-12-04", "/markets", "/markets/SOL", "/markets/predictions", "/risk", "/w/demo", "/w/demo/n/SOL-1", "/board", "/receipts", "/r/cpi-2026-11-10", "/calibration", "/alerts"];

const BOOK = process.env.BOOK ?? "";
const NET = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

async function load(browser, url) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  if (BOOK) await ctx.addCookies([{ name: "brace_book", value: BOOK, url }]);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", NET);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const types = new Map();
  const bytes = { html: 0, js: 0, css: 0, font: 0 };
  cdp.on("Network.responseReceived", (e) => types.set(e.requestId, e.type));
  cdp.on("Network.loadingFinished", (e) => {
    const t = types.get(e.requestId);
    const k = t === "Document" ? "html" : t === "Script" ? "js" : t === "Stylesheet" ? "css" : t === "Font" ? "font" : null;
    if (k) bytes[k] += e.encodedDataLength;
  });
  await page.addInitScript(() => {
    window.__lcp = 0;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  });
  await page.goto(url, { waitUntil: "networkidle", timeout: 120000 });
  await page.waitForTimeout(500);
  const lcp = await page.evaluate(() => window.__lcp);
  await ctx.close();
  return { lcp, ...bytes };
}

const browser = await chromium.launch();
console.log("| Route | HTML gz | Server p50 | Client JS | CSS | Fonts | LCP |");
console.log("|---|---|---|---|---|---|---|");
for (const route of ROUTES) {
  const url = base + route;
  const server = [];
  for (let i = 0; i < 6; i++) {
    const t = performance.now();
    await (await fetch(url, { headers: { "accept-encoding": "gzip", ...(BOOK ? { cookie: `brace_book=${BOOK}` } : {}) } })).arrayBuffer();
    if (i) server.push(performance.now() - t);
  }
  const runs = [];
  for (let i = 0; i < 3; i++) runs.push(await load(browser, url));
  const m = (k) => median(runs.map((r) => r[k]));
  console.log(`| \`${route}\` | ${kb(m("html"))} | ${Math.round(median(server))} ms | ${kb(m("js"))} | ${kb(m("css"))} | ${kb(m("font"))} | ${Math.round(m("lcp"))} ms |`);
}
await browser.close();
