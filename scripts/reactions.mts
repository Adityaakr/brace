/**
 * "How it usually moves": for every past release of an event type, how far
 * BTC, ETH and SOL moved in the hour after it, against the same clock hour a
 * week earlier (a quiet hour). Writes lib/reactions/reactions.json, which the
 * event pages and the model config read. Research report Appendix B, extended
 * to PPI and PCE and to ETH.
 *
 *   pnpm reactions            # ~600 klines calls, about a minute
 *
 * Data: Binance public 1-minute klines via data-api.binance.vision (no key).
 * These are spot prices, not Phoenix marks. Release times:
 *  - CPI, jobs, PPI: the BLS release calendar (bls.ics), 8:30 ET. October
 *    2025 data were delayed or never published (federal shutdown), so the
 *    rescheduled dates are used as published.
 *  - PCE: BEA's release_dates.json ("Personal Income and Outlays"), exact UTC.
 *  - FOMC: decision times from Kalshi KXFEDDECISION strike_date (2:00 ET).
 *
 * Per release T (UTC):
 *  - ref: close of the minute ending at T
 *  - excursion: the largest move either way within [T, T+60m)
 *  - close: the move at T+60m; move5: the move at T+5m (the release jump)
 *  - quiet: the same three at T − 7 days
 * Per event type and asset: median / p75 / max excursion, share of prints
 * past 1.4% and 2.1%, quiet median, event ÷ quiet, and the extra 5-minute
 * jump SD over a quiet 5 minutes: sqrt(max(0, mean(move5²) − mean(quiet5²))).
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ET = (d: string, hh = 8, mm = 30) => {
  // US DST: second Sunday of March to first Sunday of November.
  const [y, mo, day] = d.split("-").map(Number);
  const nthSun = (m: number, n: number) => {
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + 7 * (n - 1);
  };
  const dst = mo > 3 && mo < 11 ? true : mo === 3 ? day >= nthSun(3, 2) : mo === 11 ? day < nthSun(11, 1) : false;
  return Date.UTC(y, mo - 1, day, hh + (dst ? 4 : 5), mm);
};

const CPI = ["2025-01-15", "2025-02-12", "2025-03-12", "2025-04-10", "2025-05-13", "2025-06-11", "2025-07-15", "2025-08-12", "2025-09-11", "2025-10-24", "2025-12-18", "2026-01-13", "2026-02-13", "2026-03-11", "2026-04-10", "2026-05-12", "2026-06-10", "2026-07-14", "2026-08-12", "2026-09-11", "2026-10-14", "2026-11-10"];
const JOBS = ["2025-01-10", "2025-02-07", "2025-03-07", "2025-04-04", "2025-05-02", "2025-06-06", "2025-07-03", "2025-08-01", "2025-09-05", "2025-11-20", "2025-12-16", "2026-01-09", "2026-02-11", "2026-03-06", "2026-04-03", "2026-05-08", "2026-06-05", "2026-07-02", "2026-08-07", "2026-09-04", "2026-10-02", "2026-11-06"];
const PPI = ["2025-01-14", "2025-02-13", "2025-03-13", "2025-04-11", "2025-05-15", "2025-06-12", "2025-07-16", "2025-08-14", "2025-09-10", "2025-11-25", "2026-01-14", "2026-01-30", "2026-02-27", "2026-03-18", "2026-04-14", "2026-05-13", "2026-06-11", "2026-07-15", "2026-08-13", "2026-09-10", "2026-10-15", "2026-11-13"];
const PCE_UTC = ["2025-01-31T13:30Z", "2025-02-28T13:30Z", "2025-03-28T12:30Z", "2025-04-30T14:00Z", "2025-05-30T12:30Z", "2025-06-27T12:30Z", "2025-07-31T12:30Z", "2025-08-29T12:30Z", "2025-09-26T12:30Z", "2025-12-05T15:00Z", "2026-01-22T15:00Z", "2026-02-20T13:30Z", "2026-03-13T12:30Z", "2026-04-09T12:30Z", "2026-04-30T12:30Z", "2026-05-28T12:30Z", "2026-06-25T12:30Z", "2026-07-30T12:30Z", "2026-08-26T12:30Z", "2026-09-30T12:30Z", "2026-10-29T12:30Z", "2026-11-25T13:30Z"];
const FOMC_UTC = ["2025-01-29T19:00Z", "2025-03-19T18:00Z", "2025-05-07T18:00Z", "2025-06-18T18:00Z", "2025-07-30T18:00Z", "2025-09-17T18:00Z", "2025-10-29T18:00Z", "2025-12-10T19:00Z", "2026-01-28T19:00Z", "2026-03-18T18:00Z", "2026-04-29T18:00Z", "2026-06-17T18:00Z", "2026-07-29T18:00Z", "2026-09-16T18:00Z", "2026-10-28T18:00Z"];

const EVENTS: Record<string, { label: string; times: number[] }> = {
  cpi: { label: "CPI, 8:30 ET", times: CPI.map((d) => ET(d)) },
  jobs: { label: "Jobs report, 8:30 ET", times: JOBS.map((d) => ET(d)) },
  fomc: { label: "Fed decision, 2:00 ET (press conference inside the hour)", times: FOMC_UTC.map((s) => Date.parse(s)) },
  ppi: { label: "PPI, 8:30 ET", times: PPI.map((d) => ET(d)) },
  pce: { label: "PCE and personal income", times: PCE_UTC.map((s) => Date.parse(s)) },
};
const ASSETS: Record<string, string> = { BTC: "BTCUSDT", ETH: "ETHUSDT", SOL: "SOLUSDT" };

type Kline = [number, string, string, string, string];
async function klines(symbol: string, t0: number): Promise<Kline[]> {
  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1m&startTime=${t0 - 60_000}&limit=62`;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": "brace-reactions/1.0" }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return (await r.json()) as Kline[];
      if (i >= 3) throw new Error(`${r.status} ${url}`);
    } catch (e) {
      if (i >= 3) throw e;
    }
    await new Promise((res) => setTimeout(res, 400 * 2 ** i));
  }
}

let calls = 0;
async function measure(symbol: string, t: number) {
  calls++;
  const k = await klines(symbol, t);
  if (k.length < 62) throw new Error(`short klines ${symbol} ${new Date(t).toISOString()}`);
  const ref = Number(k[0][4]);
  const hour = k.slice(1, 61);
  const hi = Math.max(...hour.map((c) => Number(c[2])));
  const lo = Math.min(...hour.map((c) => Number(c[3])));
  return {
    excursion: Math.max(hi / ref - 1, 1 - lo / ref),
    close: Number(hour[59][4]) / ref - 1,
    move5: Number(hour[4][4]) / ref - 1,
  };
}

async function mapLimit<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(xs.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < xs.length) {
      const i = next++;
      out[i] = await fn(xs[i]);
    }
  }));
  return out;
}

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i - Math.floor(i));
};
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const meanSq = (xs: number[]) => xs.reduce((a, x) => a + x * x, 0) / xs.length;

const out: Record<string, unknown> = {};
const started = Date.now();
for (const [kind, ev] of Object.entries(EVENTS)) {
  const assets: Record<string, unknown> = {};
  for (const [asset, symbol] of Object.entries(ASSETS)) {
    const rows = await mapLimit(ev.times, 4, async (t) => ({ t, event: await measure(symbol, t), quiet: await measure(symbol, t - 7 * 86_400_000) }));
    const exc = rows.map((x) => x.event.excursion);
    const quiet = rows.map((x) => x.quiet.excursion);
    const jumpSd = Math.sqrt(Math.max(0, meanSq(rows.map((x) => x.event.move5)) - meanSq(rows.map((x) => x.quiet.move5))));
    assets[asset] = {
      n: rows.length,
      median: r4(q(exc, 0.5)),
      p75: r4(q(exc, 0.75)),
      max: r4(Math.max(...exc)),
      shareAbove14: r4(exc.filter((x) => x > 0.014).length / exc.length),
      shareAbove21: r4(exc.filter((x) => x > 0.021).length / exc.length),
      quietMedian: r4(q(quiet, 0.5)),
      ratio: r4(q(exc, 0.5) / q(quiet, 0.5)),
      jumpSd: r5(jumpSd),
      prints: rows.map((x) => ({ at: new Date(x.t).toISOString(), excursion: r4(x.event.excursion), close: r4(x.event.close), move5: r4(x.event.move5) })),
    };
    console.log(kind.padEnd(5), asset, "median", q(exc, 0.5).toFixed(4), "quiet", q(quiet, 0.5).toFixed(4), "jumpSd", jumpSd.toFixed(4));
  }
  out[kind] = { label: ev.label, assets };
}

const file = fileURLToPath(new URL("../lib/reactions/reactions.json", import.meta.url));
writeFileSync(
  file,
  JSON.stringify({ asOf: new Date().toISOString(), source: "Binance spot 1-minute klines (data-api.binance.vision)", windowMinutes: 60, quietOffsetDays: 7, events: out }, null, 1) + "\n",
);
console.log(`wrote ${file}: ${calls} klines calls in ${((Date.now() - started) / 1000).toFixed(1)} s`);
