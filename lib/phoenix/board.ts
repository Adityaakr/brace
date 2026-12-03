/**
 * The Markets section's data: every Phoenix market with its live stats and
 * Brace's event risk, the liq odds of an isolated position at 5x, 10x, 20x
 * and max leverage through the next release that moves it, plus the highest
 * leverage that keeps those odds at or under 1%.
 *
 * Isolated liq distance depends only on leverage and the maintenance rate,
 * not on price, so the event-risk half is cached per (markets list, event)
 * and only the live stats change every 15 s.
 */
import { classifySymbol, volFor } from "@/config/models";
import { earningsBetween, eventMoves, MACRO_EVENTS, phase } from "@/lib/events";
import { distanceForOdds, eventTouch, isolatedDistance, maintenanceRateFor, modelFor } from "@/lib/odds";
import { leverageForDistance } from "@/lib/odds/solve";
import type { EventDef, LeverageOdds, MarketBoardRow, MarketStats, Side } from "@/lib/types";
import type { IoStats } from "@/lib/receipts/io";
import { getMarkets, type MarketInfo } from "./markets";
import { getMarketStats } from "./stats";

export const BOARD_LEVERAGES = [5, 10, 20] as const;
/** Earnings this far ahead count as a market's next event. */
const EARNINGS_HORIZON_MS = 30 * 86_400_000;
const r = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;

/** The next not-yet-finished release that moves this market. */
export function nextEventFor(m: Pick<MarketInfo, "symbol" | "assetClass" | "earningsDates" | "name">, now: number, macro: EventDef[] = MACRO_EVENTS): EventDef | null {
  const candidates = [
    ...macro.filter((e) => phase(e, now) !== "done" && eventMoves(e, { symbol: m.symbol }, m.assetClass)),
    ...earningsBetween([m], now - 2 * 3600_000, now + EARNINGS_HORIZON_MS).filter((e) => phase(e, now) !== "done"),
  ];
  candidates.sort((a, b) => a.releaseAt - b.releaseAt);
  return candidates[0] ?? null;
}

type Risk = NonNullable<MarketBoardRow["eventRisk"]>;

/** Isolated liq odds through `event` at the board's leverages (and the market max). */
export function eventRiskFor(m: Pick<MarketInfo, "symbol" | "assetClass" | "tiers" | "maintenanceFactor">, event: EventDef): Risk {
  const maxLev = m.tiers[0]?.maxLeverage ?? 20;
  const mRate = maintenanceRateFor(m, 0) || 0.5 / maxLev;
  const { model, window, jumpSd } = modelFor({ symbol: m.symbol }, event, { assetClass: m.assetClass });
  const levs = [...new Set([...BOARD_LEVERAGES.filter((l) => l < maxLev), maxLev])];
  const known: Record<Side, [number, number][]> = { long: [], short: [] };
  const odds: LeverageOdds[] = levs.map((leverage) => {
    const at = (side: Side) => {
      const d = isolatedDistance(side, 1 / leverage, mRate);
      const p = eventTouch(d, side, model, window);
      known[side].push([d, p]);
      return p;
    };
    return { leverage, long: r(at("long"), 8), short: r(at("short"), 8) };
  });
  const safe = (side: Side) => {
    const d = distanceForOdds(0.01, side, model, window, known[side]);
    return r(Math.min(maxLev, Math.max(1, leverageForDistance(d, side, mRate))), 2);
  };
  return { eventId: event.id, jumpSd: r(jumpSd, 6), odds, safeLeverage: { long: safe("long"), short: safe("short") } };
}

const riskCache = new Map<string, Risk>();
function cachedRisk(m: MarketInfo, event: EventDef): Risk {
  const tierKey = m.tiers.map((t) => `${t.maxLeverage}:${t.initialMarginRate}`).join(",");
  const key = `${m.symbol}|${event.id}|${tierKey}|${m.maintenanceFactor}`;
  let v = riskCache.get(key);
  if (!v) {
    if (riskCache.size > 2000) riskCache.clear();
    v = eventRiskFor(m, event);
    riskCache.set(key, v);
  }
  return v;
}

/**
 * Fill the event-risk cache in slices, yielding to the event loop between
 * them, so a cold board (~115 markets) never blocks other requests on the
 * instance for more than a few milliseconds at a time.
 */
async function warmRisk(markets: Iterable<MarketInfo>, now: number, sliceMs = 8): Promise<void> {
  let t = performance.now();
  for (const m of markets) {
    if (m.status !== "active") continue;
    const assetClass = m.assetClass ?? classifySymbol(m.symbol);
    const event = nextEventFor({ ...m, assetClass }, now);
    if (event) cachedRisk({ ...m, assetClass }, event);
    if (performance.now() - t > sliceMs) {
      await new Promise((resolve) => setImmediate(resolve));
      t = performance.now();
    }
  }
}

/** Pure join: markets × stats × next event. */
export function buildMarketBoard(markets: Iterable<MarketInfo>, stats: Map<string, MarketStats> | null, now: number): MarketBoardRow[] {
  const rows: MarketBoardRow[] = [];
  for (const m of markets) {
    if (m.status !== "active") continue;
    const assetClass = m.assetClass ?? classifySymbol(m.symbol);
    const event = nextEventFor({ ...m, assetClass }, now);
    rows.push({
      symbol: m.symbol,
      name: m.name,
      assetClass,
      ...(m.logoUri ? { logoUri: m.logoUri } : {}),
      ...(m.displayColor ? { displayColor: m.displayColor } : {}),
      maxLeverage: m.tiers[0]?.maxLeverage ?? 1,
      maintenanceRate: r(maintenanceRateFor(m, 0), 6),
      takerFee: m.takerFee,
      makerFee: m.makerFee,
      isolatedOnly: m.isolatedOnly,
      annualVol: volFor(m.symbol, assetClass),
      stats: stats?.get(m.symbol) ?? null,
      nextEvent: event ? { id: event.id, kind: event.kind, title: event.title, releaseAt: event.releaseAt } : null,
      eventRisk: event ? cachedRisk({ ...m, assetClass }, event) : null,
    });
  }
  // Most traded first; markets without stats last.
  return rows.sort((a, b) => (b.stats?.volume24hUsd ?? -1) - (a.stats?.volume24hUsd ?? -1) || a.symbol.localeCompare(b.symbol));
}

export interface MarketBoard {
  rows: MarketBoardRow[];
  /** Phoenix's stats snapshot time (epoch ms), or null when stats were unavailable. */
  statsAt: number | null;
  asOf: number;
}

/** All Phoenix markets with live stats and event risk. Never throws: stats may be null. */
export async function getMarketBoard(opts: { now?: number; stats?: IoStats } = {}): Promise<MarketBoard> {
  const now = opts.now ?? Date.now();
  const [markets, stats] = await Promise.all([getMarkets(opts.stats), getMarketStats(opts.stats)]);
  await warmRisk(markets.values(), now);
  const rows = buildMarketBoard(markets.values(), stats, now);
  const statsAt = stats ? Math.max(0, ...[...stats.values()].map((s) => s.at)) : null;
  return { rows, statsAt, asOf: now };
}
