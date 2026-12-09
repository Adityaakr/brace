// The trade header's market picker: does it open fast, filter fast, and does a
// swipe scroll the list (not the page) without dropped frames?
//
//   node scripts/measure-picker.mjs https://bracemarkets.com
//   RUNS=5 node scripts/measure-picker.mjs http://localhost:3000
//
// Desktop is 1440x900 unthrottled; phone is 390x844, touch, 4x CPU throttle.
// open:   click on "SOL-PERP" until the 20th market row is on screen (list warm
//         from the hover prefetch, as for a visitor).
// filter: one keystroke until the list shows the new matches.
// scroll: a wheel turn (desktop) or a 300 px touch swipe (phone) inside the
//         list; reports how far the list and the page moved, and the p95 frame
//         gap while it moved (16.7 ms is 60 fps).
// pills:  the drawn height of the class pills (they were once clipped to 10 px).
import { chromium, devices } from "@playwright/test";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const RUNS = Number(process.env.RUNS ?? 3);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const LIST = '[role=listbox][aria-label="Markets"]';

async function once(browser, phone) {
  const ctx = await browser.newContext(
    phone ? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } : { viewport: { width: 1440, height: 900 } },
  );
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  if (phone) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto(`${base}/trade/SOL`, { waitUntil: "load" });
  const btn = page.getByRole("button", { name: /SOL-PERP/ });
  await btn.waitFor({ timeout: 60_000 });
  await btn.hover().catch(() => {});
  await page.waitForResponse((r) => r.url().includes("/api/v1/markets"), { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(500);

  let t = Date.now();
  await btn.click();
  await page.getByRole("option").nth(19).waitFor();
  const open = Date.now() - t;
  // Let the page finish any scroll that makes room for the dropdown before swiping.
  await page.waitForTimeout(900);

  const pills = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button[aria-pressed]")].find((x) => /^Crypto/.test(x.textContent ?? ""));
    return b ? Math.round(b.getBoundingClientRect().height) : null;
  });

  const box = await page.locator(LIST).boundingBox();
  const start = await page.evaluate((s) => ({ win: scrollY, list: document.querySelector(s).scrollTop }), LIST);
  await page.evaluate(() => {
    window.__gaps = [];
    let last = performance.now();
    const tick = (now) => {
      window.__gaps.push(now - last);
      last = now;
      if (window.__gaps.length < 90) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  if (phone) {
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height * 0.75);
    await cdp.send("Input.synthesizeScrollGesture", { x, y, yDistance: -300, gestureSourceType: "touch", speed: 900 });
  } else {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 400);
  }
  await page.waitForTimeout(900);
  const end = await page.evaluate((s) => ({ win: scrollY, list: document.querySelector(s).scrollTop, gaps: window.__gaps }), LIST);
  const gaps = end.gaps.slice(1).sort((a, b) => a - b);
  const p95 = gaps[Math.floor(gaps.length * 0.95)] ?? 0;

  const search = page.getByRole("combobox", { name: "Search markets" });
  const before = await page.getByRole("option").count();
  t = Date.now();
  await search.fill("x");
  await page.waitForFunction((n) => document.querySelectorAll("[role=option]").length !== n, before);
  const filter = Date.now() - t;

  await ctx.close();
  return { open, filter, pills, listMoved: end.list - start.list, pageMoved: end.win - start.win, p95 };
}

const browser = await chromium.launch();
console.log(`${base}  runs=${RUNS}`);
for (const phone of [false, true]) {
  const rs = [];
  for (let i = 0; i < RUNS; i++) rs.push(await once(browser, phone));
  const m = (k) => median(rs.map((r) => r[k]));
  console.log(
    `${phone ? "phone  " : "desktop"}  open ${m("open")} ms · filter ${m("filter")} ms · pills ${m("pills")} px · ` +
      `scroll: list +${m("listMoved")} px, page +${m("pageMoved")} px, p95 frame ${m("p95").toFixed(1)} ms`,
  );
}
await browser.close();
