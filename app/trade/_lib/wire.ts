/**
 * The terminal's first-paint payload in compact tuples, and their expansion
 * on the client. Client-safe: no server imports.
 */
import type { MarketSpec } from "@/lib/terminal/account";
import type { Bar } from "@/lib/terminal/candles";

/**
 * One market's trading spec, ~60 bytes instead of ~450:
 * [symbol, baseLotsDecimals, tickSize, takerFee, makerFee, maintenanceFactor, isolatedOnly, tiers [maxLeverage, maxSizeBase][]].
 */
export type SpecRow = [string, number, number, number, number, number, 0 | 1, [number, number][]];

/** A bar as [t ms, markO, markH, markL, markC, o, h, l, c, volume]. */
export type BarRow = [number, number, number, number, number, number, number, number, number, number];

export function specFromRow([symbol, baseLotsDecimals, tickSize, takerFee, makerFee, maintenanceFactor, iso, tiers]: SpecRow): MarketSpec {
  return {
    symbol,
    baseLotsDecimals,
    tickSize,
    takerFee,
    makerFee,
    maintenanceFactor,
    isolatedOnly: iso === 1,
    maxLeverage: tiers[0]?.[0] ?? 1,
    tiers: tiers.map(([maxLeverage, maxSizeBase]) => ({ maxLeverage, maxSizeBase, initialMarginRate: 1 / maxLeverage })),
  };
}

export function barsFromRows(rows: readonly BarRow[]): Bar[] {
  return rows.map(([t, mo, mh, ml, mc, o, h, l, c, v]) => ({ t: Math.floor(t / 1000), mo, mh, ml, mc, o, h, l, c, v }));
}
