/**
 * Server side of the trade terminal (import types only from client code): everything the first paint needs, from
 * Brace's warm per-instance caches (markets 10 min, stats 15 s, book 1.5 s,
 * candles per timeframe, tape 2 s). The browser then goes live on Phoenix's
 * WebSocket and never asks this page again.
 */
import { DEFAULT_TF } from "@/lib/terminal/candles";
import { getCandles, getOrderbook, getTrades, type Candle } from "@/lib/phoenix/marketdata";
import { getMarkets } from "@/lib/phoenix/markets";
import type { Book, Print } from "@/lib/terminal/market";
import type { AssetClass } from "@/lib/types";
import { getMarketsView, type MarketRow } from "../../_lib/catalog";
import { liveEvents, specRows, type LiveEvent } from "../../_lib/live";
import type { BarRow, SpecRow } from "./wire";

/*
 * Client components import only types from this module (values live in
 * ./wire): a value import of this file would pull the Rise SDK and the
 * whole calendar into the browser bundle.
 */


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
export type TerminalEvent = LiveEvent;

export interface TerminalData {
  symbol: string;
  row: MarketRow;
  specs: SpecRow[];
  classes: Record<string, AssetClass>;
  candles: BarRow[];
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
    getCandles(sym, { timeframe: DEFAULT_TF, limit: 300 }, now).catch(() => [] as Candle[]),
    getOrderbook(sym, 60).catch(() => null),
    getTrades(sym, 40).catch(() => []),
  ]);

  const { specs, classes } = specRows(markets.values());
  const events: TerminalEvent[] = liveEvents(now, markets.values());

  return {
    symbol: sym,
    row,
    specs,
    classes,
    candles: candles.map((c): BarRow => [c.t, r6(c.markO), r6(c.markH), r6(c.markL), r6(c.markC), r6(c.o), r6(c.h), r6(c.l), r6(c.c), r6(c.v)]),
    book: book ? { bids: book.bids, asks: book.asks, at: book.asOf } : null,
    tape: trades.map((t) => ({ at: t.at, price: t.price, size: t.size, side: t.side, sig: t.signature })),
    events,
    now,
  };
}

/** Six significant digits: below any Phoenix tick, a third of the JSON. */
function r6(v: number): number {
  return Number.isFinite(v) ? Number(v.toPrecision(6)) : 0;
}
