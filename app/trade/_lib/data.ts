/**
 * Server side of the trade terminal (import types only from client code): everything the first paint needs, from
 * Brace's warm per-instance caches (markets 10 min, stats 15 s, book 1.5 s,
 * candles per timeframe, tape 2 s). The browser then goes live on Phoenix's
 * WebSocket and never asks this page again.
 */
import type { Ladder } from "@/lib/crowd/implied";
import type { VolChoice } from "@/lib/phoenix/vol";
import { DEFAULT_TF } from "@/lib/terminal/candles";
import { getCandles, getOrderbook, getTrades, type Candle } from "@/lib/phoenix/marketdata";
import type { Book, Print } from "@/lib/terminal/market";
import type { AssetClass } from "@/lib/types";
import { getMarketsView, sharedMarkets as getMarkets, type MarketRow } from "../../_lib/catalog";
import { crowdLadders } from "../../_lib/crowd";
import { liveEvents, specRows, type LiveEvent } from "../../_lib/live";
import { liveVolFor } from "../../_lib/vol";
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
  /** The vol this market's odds use: live EWMA of Phoenix marks, else config (labelled). */
  vol: VolChoice;
  /** Crowd "touches $K" ladders on this market (SOL, BTC, ETH), for the ticket's crowd odds. */
  ladders: Ladder[];
  now: number;
}

/**
 * The first paint's market data within a budget. The browser goes live on
 * Phoenix's WebSocket as soon as it loads, so a snapshot a minute old paints
 * the same terminal: when the fresh read is slower than `budgetMs`, the last
 * one for this market (at most `maxAgeMs` old) answers instead, and the fresh
 * one still lands in the cache for the next view. Phoenix's candles, book and
 * fills calls take 0.2-2.6 s when it is slow (docs/PERF.md, terminal), which
 * was the whole of /trade's server time.
 *
 * With no snapshot (a market's first view on this instance) the fresh read
 * gets `coldMs`, then this rejects so the caller paints without it: the chart
 * reads its candles from the browser and the book and tape fill from the
 * WebSocket. Behind Phoenix's 429s a cold read with retries could hold the
 * whole terminal for 20 s or more.
 */
const lastSnap = new Map<string, { at: number; value: unknown }>();
export async function withinBudget<T>(key: string, fresh: Promise<T>, budgetMs: number, maxAgeMs: number, now = Date.now(), coldMs = COLD_MS): Promise<T> {
  const keep = fresh.then((v) => {
    lastSnap.set(key, { at: Date.now(), value: v });
    if (lastSnap.size > 600) lastSnap.delete(lastSnap.keys().next().value!);
    return v;
  });
  const last = lastSnap.get(key);
  if (!last || now - last.at > maxAgeMs) {
    let cold: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      cold = setTimeout(() => reject(new Error(`${key}: no answer within ${coldMs} ms`)), coldMs);
    });
    try {
      return await Promise.race([keep, late]);
    } finally {
      clearTimeout(cold);
      keep.catch(() => {});
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(last.value as T), budgetMs);
  });
  try {
    return await Promise.race([keep, late]);
  } finally {
    clearTimeout(timer);
    keep.catch(() => {});
  }
}

const BUDGET_MS = 150;
/** A market's first read on an instance: past this, the terminal paints and the browser fills in. */
const COLD_MS = 3_000;

export async function getTerminalData(symbol: string, now: number): Promise<TerminalData | null> {
  const sym = symbol.toUpperCase();
  const [view, markets] = await Promise.all([getMarketsView(now), getMarkets()]);
  const row = view.rows.find((r) => r.symbol === sym);
  const info = markets.get(sym);
  if (!row || !info) return null;

  const [candles, book, trades, vol, ladders] = await Promise.all([
    withinBudget(`c:${sym}`, getCandles(sym, { timeframe: DEFAULT_TF, limit: 300 }, now), BUDGET_MS, 120_000).catch(() => [] as Candle[]),
    withinBudget(`b:${sym}`, getOrderbook(sym, 60), BUDGET_MS, 60_000).catch(() => null),
    withinBudget(`t:${sym}`, getTrades(sym, 40), BUDGET_MS, 60_000).catch(() => []),
    // A cold estimate gets 2.5 s; after that the page paints on config vol (labelled) and the next view is live.
    liveVolFor(sym, info.assetClass ?? row.assetClass, 2_500),
    crowdLadders(sym).catch(() => [] as Ladder[]),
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
    vol,
    ladders,
    now,
  };
}

/** Six significant digits: below any Phoenix tick, a third of the JSON. */
function r6(v: number): number {
  return Number.isFinite(v) ? Number(v.toPrecision(6)) : 0;
}
