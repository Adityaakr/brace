/**
 * Live stats for every Phoenix market in one call
 * (`GET /v1/markets/stats/latest`, ~44 KB): mark, oracle, 24h change, open
 * interest, volume, funding. Cached 15 s per instance with in-flight dedupe;
 * on failure the last good snapshot, else null (the board still renders
 * without stats), with a 30 s cooldown before asking Phoenix again.
 */
import { fetchJson, type IoStats } from "@/lib/receipts/io";
import type { MarketStats } from "@/lib/types";
import { PHOENIX_API } from "./api";
import { memo } from "./cache";

/** Wire shape. Funding rates are percent (0.001 = 0.001%); OI in base units. */
export interface RawMarketStats {
  symbol: string;
  timestamp_ms: string | number;
  mark_price: number;
  oracle_price?: number | null;
  prev_day_mark_price?: number | null;
  open_interest?: number | null;
  day_volume_usd?: number | null;
  day_volume_base?: number | null;
  current_funding_rate?: number | null;
  eight_hour_funding_rate?: number | null;
  annualized_funding_rate?: number | null;
  market_cap?: number | null;
}

const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;
const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseMarketStats(raw: RawMarketStats): MarketStats | null {
  const mark = n(raw.mark_price);
  if (mark === null || mark <= 0) return null;
  const prev = n(raw.prev_day_mark_price);
  const oi = n(raw.open_interest) ?? 0;
  return {
    symbol: raw.symbol,
    markPrice: mark,
    oraclePrice: n(raw.oracle_price),
    prevDayMarkPrice: prev,
    change24h: prev && prev > 0 ? round((mark - prev) / prev, 8) : null,
    openInterest: oi,
    openInterestUsd: round(oi * mark, 2),
    volume24hUsd: n(raw.day_volume_usd) ?? 0,
    volume24hBase: n(raw.day_volume_base) ?? 0,
    fundingRateHourly: (n(raw.current_funding_rate) ?? 0) / 100,
    fundingRate8h: (n(raw.eight_hour_funding_rate) ?? 0) / 100,
    fundingRateAnnual: (n(raw.annualized_funding_rate) ?? 0) / 100,
    marketCap: n(raw.market_cap),
    at: Number(raw.timestamp_ms) || 0,
  };
}

export function parseMarketStatsList(body: { markets?: RawMarketStats[] } | RawMarketStats[]): Map<string, MarketStats> {
  const list = Array.isArray(body) ? body : (body.markets ?? []);
  const out = new Map<string, MarketStats>();
  for (const r of list) {
    const s = parseMarketStats(r);
    if (s) out.set(s.symbol, s);
  }
  return out;
}

export const STATS_TTL_MS = 15_000;
/** Past the TTL, stats up to this old are served at once while one refresh runs behind them. */
export const STATS_SWR_MS = 120_000;
const COOLDOWN_MS = 30_000;
let failedUntil = 0;
let lastStats: IoStats | undefined;

const statsMemo = memo(async () => {
  const body = await fetchJson<{ markets: RawMarketStats[] }>(`${PHOENIX_API}/v1/markets/stats/latest`, {
    stats: lastStats,
    timeoutMs: 6_000,
    retries: 1,
  });
  return parseMarketStatsList(body);
}, STATS_TTL_MS, Date.now, { swrMs: STATS_SWR_MS });

/** Live stats by symbol, or null when Phoenix is unavailable and nothing is cached. Never throws. */
export async function getMarketStats(stats?: IoStats): Promise<Map<string, MarketStats> | null> {
  lastStats = stats;
  if (Date.now() < failedUntil) return statsMemo.peek() ?? null;
  try {
    return await statsMemo.get();
  } catch {
    failedUntil = Date.now() + COOLDOWN_MS;
    return null;
  }
}

export function clearMarketStatsCache() {
  statsMemo.clear();
  failedUntil = 0;
}
