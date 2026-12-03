#!/usr/bin/env node
// Calibrate release-jump sizes from Phoenix's own mark history.
//
// For every past jobs report, CPI print and Fed decision (release times from
// Kalshi's public API: payrolls/CPI markets close one minute before the
// release; Fed events carry the decision time), read Phoenix 1-minute mark
// candles for the same 90-minute window the model uses (30 min before the
// release to 60 after) and for the same clock window on quiet days (the 5
// days before, skipping other release days). Then
//
//   jumpSd² ≈ E[r_event²] − E[r_quiet²]
//
// i.e. the window variance the release adds on top of ordinary diffusion.
// Usage: node scripts/calibrate-jumps.mjs [SYMBOLS...] > calibration.json
// Read-only; bounded concurrency (4) with retries.

const PHX = "https://perp-api.phoenix.trade";
const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";
const SYMBOLS = process.argv.slice(2).length ? process.argv.slice(2) : ["BTC", "ETH", "SOL", "QQQ", "SPY", "NVDA", "GOLD", "EURUSD"];
const SINCE = Date.UTC(2026, 0, 1);
const MIN = 60_000;
// Liquidation distances checked for empirical touches (SOL 20x is 3.06%).
const TOUCH_LEVELS = [0.01, 0.02, 0.0306, 0.05];
const DAY = 86_400_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url, tries = 7) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      if (i + 1 >= tries) throw e;
      await sleep(600 * 2 ** i);
    }
  }
}

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]).catch(() => null);
      }
    }),
  );
  return out;
}

// BLS 2026 release calendar (Employment Situation, CPI), used for releases
// whose Kalshi markets are archived. Each is checked below for a volatility
// spike in the release minute on Phoenix; `spike` is reported per event.
const BLS_2026 = {
  jobs: ["01-09", "02-06", "03-06", "04-03", "05-08", "06-05", "07-02", "08-07", "09-04", "10-02", "11-06"],
  cpi: ["01-13", "02-11", "03-11", "04-10", "05-12", "06-10", "07-14", "08-12", "09-11", "10-14", "11-10"],
};
/** 8:30am ET as UTC ms (EDT from Mar 8 to Oct 31, 2026). */
function blsTime(mmdd) {
  const [m, d] = mmdd.split("-").map(Number);
  const edt = (m > 3 && m < 11) || (m === 3 && d >= 8);
  return Date.UTC(2026, m - 1, d, edt ? 12 : 13, 30);
}

async function releaseTimes() {
  const events = [];
  for (const [kind, days] of Object.entries(BLS_2026)) {
    for (const mmdd of days) events.push({ id: `BLS-${kind}-2026-${mmdd}`, kind, t: blsTime(mmdd), source: "bls-calendar" });
  }
  for (const [series, kind] of [["KXPAYROLLS", "jobs"], ["KXCPI", "cpi"]]) {
    const d = await getJson(`${KALSHI}/events?series_ticker=${series}&status=settled&limit=100`);
    for (const e of d?.events ?? []) {
      const m = await getJson(`${KALSHI}/markets?event_ticker=${e.event_ticker}&limit=1`);
      const close = m?.markets?.[0]?.close_time;
      if (!close) continue;
      const t = Date.parse(close) + MIN; // markets close at 8:29 ET, release 8:30
      if (t >= SINCE && !events.some((x) => x.kind === kind && x.t === t)) events.push({ id: e.event_ticker, kind, t, source: "kalshi" });
      else if (events.some((x) => x.kind === kind && x.t === t)) events.find((x) => x.kind === kind && x.t === t).source = "bls-calendar+kalshi";
      await sleep(450);
    }
  }
  const fed = await getJson(`${KALSHI}/events?series_ticker=KXFEDDECISION&status=settled&limit=100`);
  for (const e of fed?.events ?? []) {
    const t = Date.parse(e.strike_date);
    if (Number.isFinite(t) && t >= SINCE) events.push({ id: e.event_ticker, kind: "fomc", t, source: "kalshi" });
  }
  return events.sort((a, b) => a.t - b.t);
}

/** log return over [start, start + 90 min] from 1m mark candles; null if gaps. */
async function windowReturn(symbol, start) {
  const end = start + 90 * MIN;
  const c = await getJson(`${PHX}/v1/candles/${symbol}?timeframe=1m&startTime=${start}&endTime=${end}&limit=200`);
  if (!Array.isArray(c) || c.length < 60) return null;
  c.sort((a, b) => a.time - b.time);
  const open = c[0].markOpen ?? c[0].open;
  const close = c[c.length - 1].markClose ?? c[c.length - 1].close;
  const ranges = c.map((k) => Math.log((k.markHigh ?? k.high) / (k.markLow ?? k.low)));
  const sorted = [...ranges].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 1e-9;
  const rel = c.findIndex((k) => k.time >= start + 30 * MIN);
  const releaseMinute = rel >= 0 ? Math.max(...ranges.slice(rel, rel + 3)) : 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const k of c) {
    lo = Math.min(lo, k.markLow ?? k.low);
    hi = Math.max(hi, k.markHigh ?? k.high);
  }
  if (!(open > 0 && close > 0)) return null;
  return { r: Math.log(close / open), down: Math.log(lo / open), up: Math.log(hi / open), spike: releaseMinute / median };
}

const events = await releaseTimes();
const eventDays = new Set(events.map((e) => Math.floor(e.t / DAY)));
const jobs = [];
for (const e of events) {
  const start = e.t - 30 * MIN;
  for (const s of SYMBOLS) {
    jobs.push({ e, s, start, quiet: false });
    let added = 0;
    for (let k = 1; added < 5 && k < 12; k++) {
      const qs = start - k * DAY;
      if (eventDays.has(Math.floor((qs + 30 * MIN) / DAY))) continue;
      jobs.push({ e, s, start: qs, quiet: true });
      added++;
    }
  }
}
const results = await mapLimit(jobs, 4, async (j) => ({ ...j, w: await windowReturn(j.s, j.start) }));

const out = {};
for (const s of SYMBOLS) {
  out[s] = {};
  for (const kind of ["jobs", "cpi", "fomc"]) {
    const ev = results.filter((x) => x && x.w && !x.quiet && x.s === s && x.e.kind === kind);
    const qu = results.filter((x) => x && x.w && x.quiet && x.s === s && x.e.kind === kind);
    if (ev.length < 3 || qu.length < 6) continue;
    const ms = (xs) => xs.reduce((a, x) => a + x.w.r * x.w.r, 0) / xs.length;
    const evVar = ms(ev);
    const quVar = ms(qu);
    const jumpSd = Math.sqrt(Math.max(0, evVar - quVar));
    const range = (xs) => xs.reduce((a, x) => a + Math.max(-x.w.down, x.w.up), 0) / xs.length;
    out[s][kind] = {
      events: ev.length,
      quietWindows: qu.length,
      eventRms: +Math.sqrt(evVar).toFixed(5),
      quietRms: +Math.sqrt(quVar).toFixed(5),
      jumpSd: +jumpSd.toFixed(5),
      eventMaxExcursion: +range(ev).toFixed(5),
      quietMaxExcursion: +range(qu).toFixed(5),
      largestEventMove: +Math.max(...ev.map((x) => Math.abs(x.w.r))).toFixed(5),
      // Empirical touch frequency: share of windows whose worst move against a
      // long (down) or a short (up) reached each liquidation distance.
      touched: Object.fromEntries(
        TOUCH_LEVELS.map((d) => {
          const hit = (xs) =>
            xs.filter((x) => x.w.down <= Math.log(1 - d)).length + xs.filter((x) => x.w.up >= Math.log(1 + d)).length;
          // Counted per side: each window is one long and one short.
          return [`${(d * 100).toFixed(2)}%`, { event: `${hit(ev)}/${ev.length * 2}`, quiet: `${hit(qu)}/${qu.length * 2}` }];
        }),
      ),
    };
  }
}
// Release-minute spike on BTC (release-minute range / median minute range):
// a real print shows a multiple; a wrong date shows ~1.
const spikes = Object.fromEntries(
  events.map((e) => {
    const x = results.find((y) => y && y.w && !y.quiet && y.s === SYMBOLS[0] && y.e.id === e.id);
    return [e.id, x ? +x.w.spike.toFixed(1) : null];
  }),
);
process.stdout.write(
  JSON.stringify(
    {
      asOf: new Date().toISOString(),
      since: new Date(SINCE).toISOString(),
      events: events.map((e) => ({ ...e, at: new Date(e.t).toISOString(), spike: spikes[e.id] })),
      bySymbol: out,
    },
    null,
    2,
  ) + "\n",
);
