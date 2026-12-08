/**
 * Phoenix market metadata: leverage tiers, maintenance factor, fees, lot
 * decimals and asset class. One upstream call (~245 KB) per 10 minutes per
 * server instance, parsed into a slim Map.
 */
import { classifySymbol } from "@/config/models";
import { fetchJson, type IoStats } from "@/lib/receipts/io";
import type { Market, Tier } from "@/lib/types";
import { PHOENIX_API, type RawMarket } from "./api";
import { memo } from "./cache";

/** Market plus the wire detail needed to decode positions. */
export interface MarketInfo extends Market {
  baseLotsDecimals: number;
  /** Quote lots per base lot per tick; null when only the bundled snapshot loaded. */
  tickSize?: number | null;
}

export function parseMarket(raw: RawMarket): MarketInfo {
  const scale = 10 ** raw.baseLotsDecimals;
  const tiers: Tier[] = [];
  for (const t of raw.leverageTiers ?? []) {
    if (!(t.maxLeverage > 0)) continue;
    const maxSizeBase = t.maxSizeBaseLots / scale;
    // Phoenix pads the tier list with 1x placeholders one lot above the OI
    // cap; keep them (they are real tiers) but drop exact duplicates.
    const prev = tiers[tiers.length - 1];
    if (prev && prev.maxLeverage === t.maxLeverage && prev.maxSizeBase >= maxSizeBase) continue;
    tiers.push({ maxLeverage: t.maxLeverage, maxSizeBase, initialMarginRate: 1 / t.maxLeverage });
  }
  return {
    symbol: raw.symbol,
    name: raw.metadata?.name ?? raw.symbol,
    assetClass: classifySymbol(raw.symbol, raw.metadata?.assetClass),
    status: raw.marketStatus,
    logoUri: raw.metadata?.logoUri ?? undefined,
    displayColor: raw.metadata?.displayColor ?? undefined,
    tiers,
    maintenanceFactor: (raw.riskFactors?.maintenanceBps ?? 5000) / 10_000,
    takerFee: raw.takerFee,
    makerFee: raw.makerFee,
    isolatedOnly: raw.isolatedOnly ?? false,
    earningsDates: raw.metadata?.earningsDatesV2?.length ? raw.metadata.earningsDatesV2 : undefined,
    baseLotsDecimals: raw.baseLotsDecimals,
    tickSize: typeof raw.tickSize === "number" && raw.tickSize > 0 ? raw.tickSize : null,
  };
}

export function parseMarkets(raws: RawMarket[]): Map<string, MarketInfo> {
  const out = new Map<string, MarketInfo>();
  for (const r of raws) out.set(r.symbol, parseMarket(r));
  return out;
}

export const MARKETS_TTL_MS = 10 * 60_000;

let lastStats: IoStats | undefined;
const marketsMemo = memo(async () => {
  const raws = await fetchJson<RawMarket[]>(`${PHOENIX_API}/v1/view/exchange/markets`, {
    stats: lastStats,
    timeoutMs: 8_000,
    retries: 2,
  });
  return parseMarkets(raws);
}, MARKETS_TTL_MS, Date.now, { swrMs: 30 * 60_000 });

/** After a failed markets fetch with nothing cached, wait this long before asking Phoenix again. */
export const MARKETS_RETRY_COOLDOWN_MS = 30_000;
let failedUntil = 0;
let snapshot: Promise<Map<string, MarketInfo>> | null = null;

/**
 * The bundled markets snapshot (scripts/snapshot-markets.mjs): tiers,
 * maintenance and lot decimals change rarely, so a cold instance can still
 * price wallets while Phoenix rate-limits the 245 KB markets call. Loaded
 * lazily, only on that path.
 */
export function snapshotMarkets(): Promise<Map<string, MarketInfo>> {
  return (snapshot ??= import("./markets-snapshot.json").then((m) =>
    parseMarkets((m.default as unknown as { markets: RawMarket[] }).markets),
  ));
}

/**
 * All Phoenix markets, cached per instance for 10 minutes. On failure: the
 * last good list if this instance has one, else the bundled snapshot, with a
 * 30 s cooldown so a throttled Phoenix isn't hammered by every request.
 * Never throws.
 */
export async function getMarkets(stats?: IoStats): Promise<Map<string, MarketInfo>> {
  lastStats = stats;
  if (Date.now() < failedUntil) return marketsMemo.peek() ?? snapshotMarkets();
  try {
    return await marketsMemo.get();
  } catch {
    failedUntil = Date.now() + MARKETS_RETRY_COOLDOWN_MS;
    return snapshotMarkets();
  }
}

export function clearMarketsCache() {
  marketsMemo.clear();
  failedUntil = 0;
}
