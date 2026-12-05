/**
 * Live volatility per market: an exponentially weighted average of squared
 * log returns of Phoenix's own mark price (what liquidates), with a 3-day
 * half-life over a 30-day lookback.
 *
 * Data: 1-minute mark closes for the most recent ~6.9 days (one 9,900-bar
 * page) and 15-minute mark closes for the rest of the 30 days (one ~2,200-bar
 * page). With a 3-day half-life the 1-minute week carries ~80% of the weight.
 * Each return enters as `minutes` one-minute observations of r²/minutes, so
 * both bar sizes estimate the same per-minute variance and a gap in the data
 * is simply a longer return.
 *
 * IO: two Phoenix calls per market per refresh (~2.3 MB, ~1.5 s cold),
 * parsed straight into two Float64Arrays (time, close) and dropped; only the
 * resulting number is cached (30 minutes per instance, stale for 6 hours if
 * Phoenix fails). No caller blocks on a cold estimate for long: `liveVol`
 * returns null after `budgetMs` and the odds fall back to config vol, labelled.
 */
import { volFor, classifySymbol } from "@/config/models";
import { fetchJson } from "@/lib/receipts/io";
import type { AssetClass, VolEstimateInfo } from "@/lib/types";
import { PHOENIX_API } from "./api";
import { memoByKey } from "./cache";

export const VOL_HALF_LIFE_DAYS = 3;
export const VOL_LOOKBACK_DAYS = 30;
const MINUTES_PER_YEAR = 365 * 24 * 60;
/** Fine bars cover this much of the lookback, in 1-minute bars (one Phoenix page). */
const FINE_BARS = 9_900;
/** Less history than this (in minutes covered) → no estimate; config vol instead. */
const MIN_COVERAGE_MINUTES = 3 * 1440;
/** A one-minute mark move beyond this is a data error, not volatility. */
const MAX_ABS_RETURN_PER_MIN = 0.2;

export interface Series {
  /** Bar open times, epoch ms, ascending. */
  t: Float64Array;
  /** Mark closes. */
  c: Float64Array;
  /** Bar size, minutes. */
  minutes: number;
}

export interface VolEstimate extends VolEstimateInfo {
  annualVol: number;
  /** The last mark close used (a spot fallback when Phoenix stats are down). */
  mark: number;
}

/**
 * EWMA annual vol from one or more mark series (coarse first, then fine; they
 * must not overlap). Pure. Returns null when the data covers less than three
 * days.
 */
export function ewmaVol(series: Series[], now: number, halfLifeDays = VOL_HALF_LIFE_DAYS, lookbackDays = VOL_LOOKBACK_DAYS): VolEstimate | null {
  const lambdaPerMin = Math.LN2 / (halfLifeDays * 1440);
  const start = now - lookbackDays * 86_400_000;
  let num = 0;
  let den = 0;
  let samples = 0;
  let covered = 0;
  let asOf = 0;
  let mark = 0;
  for (const s of series) {
    for (let i = 1; i < s.t.length; i++) {
      const t0 = s.t[i - 1]!;
      const t1 = s.t[i]!;
      if (t0 < start || t1 > now + 60_000) continue;
      const c0 = s.c[i - 1]!;
      const c1 = s.c[i]!;
      if (!(c0 > 0 && c1 > 0)) continue;
      const minutes = Math.max(s.minutes, (t1 - t0) / 60_000);
      let r = Math.log(c1 / c0);
      const cap = MAX_ABS_RETURN_PER_MIN * Math.sqrt(minutes);
      if (r > cap) r = cap;
      else if (r < -cap) r = -cap;
      const ageMin = Math.max(0, (now - t1) / 60_000);
      const w = Math.exp(-lambdaPerMin * ageMin);
      num += w * r * r;
      den += w * minutes;
      samples++;
      covered += minutes;
      if (t1 > asOf) {
        asOf = t1;
        mark = c1;
      }
    }
  }
  if (covered < MIN_COVERAGE_MINUTES || !(den > 0)) return null;
  const annualVol = Math.sqrt((num / den) * MINUTES_PER_YEAR);
  if (!Number.isFinite(annualVol) || annualVol <= 0) return null;
  return {
    annualVol,
    method: "ewma",
    halfLifeDays,
    lookbackDays,
    samples,
    bars: series.map((s) => `${s.minutes}m`).reverse().join("+"),
    asOf,
    mark,
  };
}

interface RawBar {
  time?: number;
  markClose?: number;
  close?: number;
}

/** Phoenix candles → a compact (time, mark close) series. Keeps no other field. */
export function toSeries(bars: RawBar[], minutes: number): Series {
  const t = new Float64Array(bars.length);
  const c = new Float64Array(bars.length);
  let n = 0;
  for (const b of bars) {
    const close = typeof b.markClose === "number" && b.markClose > 0 ? b.markClose : typeof b.close === "number" && b.close > 0 ? b.close : 0;
    if (typeof b.time !== "number" || !(close > 0)) continue;
    t[n] = b.time;
    c[n] = close;
    n++;
  }
  // Phoenix returns ascending bars; sort defensively only if it did not.
  const out = { t: t.subarray(0, n), c: c.subarray(0, n), minutes };
  for (let i = 1; i < n; i++) {
    if (out.t[i]! < out.t[i - 1]!) {
      const idx = Array.from({ length: n }, (_, k) => k).sort((a, b) => out.t[a]! - out.t[b]!);
      return { t: Float64Array.from(idx, (k) => out.t[k]!), c: Float64Array.from(idx, (k) => out.c[k]!), minutes };
    }
  }
  return out;
}

export type FetchBars = (symbol: string, timeframe: "1m" | "15m", from: number, to: number, limit: number) => Promise<RawBar[]>;

const phoenixBars: FetchBars = async (symbol, timeframe, from, to, limit) => {
  const url = `${PHOENIX_API}/v1/candles_v2/${encodeURIComponent(symbol)}?timeframe=${timeframe}&from=${from}&to=${to}&limit=${limit}`;
  const body = await fetchJson<{ bars?: RawBar[] }>(url, { timeoutMs: 10_000, retries: 3 });
  return body.bars ?? [];
};

/** Fetch both pages and estimate. Throws when Phoenix fails; null when history is too short. */
export async function measureVol(symbol: string, now = Date.now(), fetchBars: FetchBars = phoenixBars): Promise<VolEstimate | null> {
  const sym = symbol.toUpperCase();
  const fineFrom = Math.floor((now - FINE_BARS * 60_000) / 60_000) * 60_000;
  const coarseFrom = Math.floor((now - VOL_LOOKBACK_DAYS * 86_400_000) / 900_000) * 900_000;
  const [fine, coarse] = await Promise.all([
    fetchBars(sym, "1m", fineFrom, now, 10_000),
    fetchBars(sym, "15m", coarseFrom, fineFrom, 3_000),
  ]);
  return ewmaVol([toSeries(coarse, 15), toSeries(fine, 1)], now);
}

const memo = memoByKey<VolEstimate | null>((sym) => measureVol(sym), 30 * 60_000, 300, Date.now, {
  staleOnError: () => true,
  maxStaleMs: 6 * 3_600_000,
});

/**
 * The cached live vol for a market, or null (no data, or not ready within
 * `budgetMs`: the estimate keeps loading in the background for the next
 * caller).
 */
export async function liveVol(symbol: string, budgetMs = 4_000): Promise<VolEstimate | null> {
  const p = memo.get(symbol.toUpperCase()).catch(() => null);
  if (!(budgetMs > 0) || !Number.isFinite(budgetMs)) return p;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** What the odds engine should use for a market: the live estimate, else config, labelled either way. */
export interface VolChoice {
  annualVol: number;
  volSource: "realized" | "config";
  vol?: VolEstimateInfo;
  /** Last Phoenix mark behind a live estimate. */
  mark?: number;
}

export function volChoice(symbol: string, assetClass: AssetClass | undefined, est: VolEstimate | null): VolChoice {
  if (est) {
    const { annualVol, mark, ...info } = est;
    return { annualVol, volSource: "realized", vol: info, ...(mark > 0 ? { mark } : {}) };
  }
  return { annualVol: volFor(symbol, assetClass ?? classifySymbol(symbol)), volSource: "config" };
}
