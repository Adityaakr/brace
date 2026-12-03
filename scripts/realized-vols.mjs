#!/usr/bin/env node
// Realized annualised volatility for every active Phoenix market, from 30 days
// of hourly mark candles. Prints a JSON map { SYMBOL: { vol30d, vol7d, assetClass, hours } }.
// Usage: node scripts/realized-vols.mjs > /tmp/vols.json
// Bounded concurrency (6) and retries keep it polite to the public API.
const API = "https://perp-api.phoenix.trade";
const HOURS_PER_YEAR = 365 * 24;

async function getJson(url, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" } });
      if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
      if (!r.ok) return null;
      return await r.json();
    } catch (e) {
      if (i + 1 >= tries) throw e;
      await new Promise((res) => setTimeout(res, 500 * 2 ** i));
    }
  }
}

function stdev(xs) {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

const markets = await getJson(`${API}/v1/view/exchange/markets`);
const active = markets.filter((m) => m.marketStatus === "active");
const end = Date.now();
const start = end - 30 * 24 * 3600 * 1000;
const out = {};
let idx = 0;
async function worker() {
  while (idx < active.length) {
    const m = active[idx++];
    const candles = await getJson(
      `${API}/v1/candles/${m.symbol}?timeframe=1h&startTime=${start}&endTime=${end}&limit=1000`,
    ).catch(() => null);
    if (!Array.isArray(candles) || candles.length < 48) continue;
    candles.sort((a, b) => a.time - b.time);
    const closes = candles.map((c) => c.markClose ?? c.close).filter((p) => p > 0);
    const rets = [];
    for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
    const r7 = rets.slice(-24 * 7);
    out[m.symbol] = {
      assetClass: m.metadata?.assetClass ?? "other",
      vol30d: +(stdev(rets) * Math.sqrt(HOURS_PER_YEAR)).toFixed(4),
      vol7d: +(stdev(r7) * Math.sqrt(HOURS_PER_YEAR)).toFixed(4),
      hours: rets.length,
    };
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
process.stdout.write(JSON.stringify({ asOf: new Date(end).toISOString(), markets: sorted }, null, 2) + "\n");
