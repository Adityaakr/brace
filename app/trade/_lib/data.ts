/**
 * Server side of the trade terminal: everything the first paint needs, from
 * Brace's warm per-instance caches (markets 10 min, stats 15 s, book 1.5 s,
 * candles per timeframe, tape 2 s). The browser then goes live on Phoenix's
 * WebSocket and never asks this page again.
 */
import { calendarEvents } from "@/lib/events";
import { getCandles, getOrderbook, getTrades, type Candle } from "@/lib/phoenix/marketdata";
import { getMarkets } from "@/lib/phoenix/markets";
import type { MarketSpec } from "@/lib/terminal/account";
import type { Book, Print } from "@/lib/terminal/market";
import type { AssetClass, EventKind } from "@/lib/types";
import { getMarketsView, type MarketRow } from "../../_lib/catalog";

/** Default chart timeframe on first paint. */
export const DEFAULT_TF = "15m" as const;
const DAY = 86_400_000;

/** One row of the market picker. */
export interface PickerRow {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  logoUri?: string;
  color?: string;
  mark: number | null;
  change24h: number | null;
  volume24hUsd: number;
  oiUsd: number;
  maxLeverage: number;
  /** Short label and time of the next release that moves it. */
  next: { short: string; at: number } | null;
}

/** An event the terminal draws and prices (macro, rates, central banks, earnings…). */
export interface TerminalEvent {
  id: string;
  kind: EventKind;
  short: string;
  title: string;
  releaseAt: number;
  moves: AssetClass[];
  symbol?: string;
  sourceZone: string;
}

export interface TerminalData {
  symbol: string;
  row: MarketRow;
  specs: MarketSpec[];
  classes: Record<string, AssetClass>;
  picker: PickerRow[];
  candles: Candle[];
  book: Book | null;
  tape: Print[];
  /** Releases from two weeks back to 30 days ahead, every market (earnings included). */
  events: TerminalEvent[];
  now: number;
}

export async function getTerminalData(symbol: string, now: number): Promise<TerminalData | null> {
  const sym = symbol.toUpperCase();
  const [view, markets] = await Promise.all([getMarketsView(now), getMarkets()]);
  const row = view.rows.find((r) => r.symbol === sym);
  const info = markets.get(sym);
  if (!row || !info) return null;

  const [candles, book, trades] = await Promise.all([
    getCandles(sym, { timeframe: DEFAULT_TF, limit: 400 }, now).catch(() => [] as Candle[]),
    getOrderbook(sym, 60).catch(() => null),
    getTrades(sym, 40).catch(() => []),
  ]);

  const specs: MarketSpec[] = [];
  const classes: Record<string, AssetClass> = {};
  for (const m of markets.values()) {
    classes[m.symbol] = m.assetClass;
    specs.push({
      symbol: m.symbol,
      baseLotsDecimals: m.baseLotsDecimals,
      tickSize: m.tickSize ?? 0,
      tiers: m.tiers,
      maintenanceFactor: m.maintenanceFactor,
      takerFee: m.takerFee,
      makerFee: m.makerFee,
      maxLeverage: m.tiers[0]?.maxLeverage ?? 1,
      isolatedOnly: m.isolatedOnly,
    });
  }

  const events: TerminalEvent[] = calendarEvents({ from: now - 14 * DAY, to: now + 30 * DAY, markets: markets.values() }).map((e) => ({
    id: e.id,
    kind: e.kind,
    short: e.kind === "earnings" && e.symbol ? `${e.symbol} earnings` : e.short,
    title: e.title,
    releaseAt: e.releaseAt,
    moves: e.moves,
    ...(e.symbol ? { symbol: e.symbol } : {}),
    sourceZone: e.sourceZone,
  }));

  const picker: PickerRow[] = view.rows.map((r) => ({
    symbol: r.symbol,
    name: r.name,
    assetClass: r.assetClass,
    logoUri: r.logoUri,
    color: r.color,
    mark: r.mark,
    change24h: r.change24h,
    volume24hUsd: r.volume24hUsd,
    oiUsd: r.oiUsd,
    maxLeverage: r.maxLeverage,
    next: r.nextEvent ? { short: r.nextEvent.title, at: r.nextEvent.releaseAt } : null,
  }));

  return {
    symbol: sym,
    row,
    specs,
    classes,
    picker,
    candles,
    book: book ? { bids: book.bids, asks: book.asks, at: book.asOf } : null,
    tape: trades.map((t) => ({ at: t.at, price: t.price, size: t.size, side: t.side, sig: t.signature })),
    events,
    now,
  };
}
