/**
 * 24-hour sparklines for market cards and the markets table: 24 hourly mark
 * closes per symbol from Phoenix candles (~2 KB per symbol, against ~110 KB
 * for the market page's 45-day chart). Each symbol is `use cache`d for five
 * minutes across visitors; a batch fans out with at most 6 calls in flight.
 */
import { cacheLife, cacheTag } from "next/cache";
import { mapLimit } from "@/lib/markets/http";
import { PHOENIX_API } from "@/lib/phoenix";
import { fetchJson } from "@/lib/receipts/io";

const HOUR = 3600_000;

/** Hourly mark closes for the last 24 h, oldest first; [] when Phoenix does not answer. */
export async function spark24h(symbol: string): Promise<number[]> {
  "use cache: remote";
  cacheLife({ stale: 120, revalidate: 300, expire: 3600 });
  cacheTag("spark", `spark:${symbol}`);
  const to = Math.floor(Date.now() / HOUR) * HOUR + HOUR;
  const from = to - 25 * HOUR;
  try {
    const body = await fetchJson<{ bars?: { time: number; markClose?: number; close?: number }[] }>(
      `${PHOENIX_API}/v1/candles_v2/${encodeURIComponent(symbol)}?timeframe=1h&from=${from}&to=${to}&limit=30`,
      { timeoutMs: 4_000, retries: 1 },
    );
    return (body.bars ?? [])
      .filter((b) => typeof b.time === "number")
      .sort((a, b) => a.time - b.time)
      .map((b) => b.markClose ?? b.close ?? NaN)
      .filter((x) => Number.isFinite(x) && x > 0)
      .slice(-24);
  } catch {
    return [];
  }
}

/** Sparklines for many symbols, six requests at a time. */
export async function sparks(symbols: string[]): Promise<Record<string, number[]>> {
  const uniq = [...new Set(symbols)].slice(0, 60);
  const out = await mapLimit(uniq, 6, (s) => spark24h(s));
  return Object.fromEntries(uniq.map((s, i) => [s, out[i]!]));
}
