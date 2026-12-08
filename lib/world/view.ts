/**
 * The World market view, assembled on the server: one market with its
 * rules, World's top of book, recent fills, probability history, past
 * rounds and sibling outcomes, plus (for an Up/Down round) the asset's
 * price over the round from Phoenix's mark. Each optional read that fails
 * is left out and named in `missing`, so the view still renders.
 *
 * Only markets Brace offers are served: World's Up/Down rounds on the five
 * assets Brace trades, and the event markets Brace links to its calendar
 * (the Fed decision). Anything else is a 404 before World is asked.
 *
 * Server only (reads through the World client, which holds the key).
 */
import { STATIC_ROWS } from "@/lib/calendar/calendar";
import { getCandles, type Timeframe } from "@/lib/phoenix/marketdata";
import { worldEventUrl } from "./config";
import { parseRoundTicker } from "./cover";
import { WORLD_EVENTS, worldEventFor } from "./events";
import { depthLadder, DEPTH_SIZES, type DepthLevel, type Outcome, type PastRound, type Point, type WorldMarketView } from "./market";
import { priceFromSubtitle, roundSeries, WINDOW_LABEL, type RoundWindow } from "./updown";
import { WorldError, type WorldClient } from "./client";
import type { WorldEvent, WorldMarket } from "./types";

const FED_EVENT = /^WXFEDTARGET-\d{2}[A-Z]{3}$/;

/** The event ticker of a market ticker Brace serves, or null. */
export function servedEvent(ticker: string): { kind: "round"; asset: string; windowMin: number; eventTicker: string } | { kind: "event"; eventTicker: string } | null {
  const round = parseRoundTicker(ticker);
  if (round) return { kind: "round", ...round, eventTicker: ticker.replace(/-\d+$/, "") };
  const ev = /^(WX[A-Z0-9]+-\d{2}[A-Z]{3})-[A-Z0-9.]{1,12}$/.exec(ticker);
  if (!ev) return null;
  const linked = Object.values(WORLD_EVENTS).some((l) => l.ticker === ev[1]) || FED_EVENT.test(ev[1]);
  return linked ? { kind: "event", eventTicker: ev[1] } : null;
}

/** The Brace calendar event a World event ticker covers (the Fed meeting), or null. */
export function braceEventFor(eventTicker: string): string | null {
  const row = STATIC_ROWS.find((r) => r.kind === "fomc" && worldEventFor(r.id)?.ticker === eventTicker);
  return row?.id ?? null;
}

const settle = async <T>(p: Promise<T>): Promise<T | null> => {
  try {
    return await p;
  } catch {
    return null;
  }
};

/** Phoenix candles over the round: 5 s bars for short rounds, 1 min for the hour. */
async function spotOver(asset: string, from: number, to: number): Promise<Point[] | null> {
  const tf: Timeframe = "1m";
  const bars = await settle(getCandles(asset, { timeframe: tf, from, to, limit: 400 }, to));
  if (!bars) return null;
  return bars.filter((b) => b.t >= from - 60_000 && b.t <= to && (b.markC || b.c) > 0).map((b) => ({ t: b.t, p: b.markC || b.c }));
}

function pastRounds(events: WorldEvent[], now: number): PastRound[] {
  return events
    .flatMap((e) => e.markets)
    .filter((m) => m.closeTime > 0 && m.closeTime <= now)
    .sort((a, b) => b.closeTime - a.closeTime)
    .slice(0, 6)
    .map((m) => ({
      ticker: m.ticker,
      openTime: m.openTime,
      closeTime: m.closeTime,
      result: m.result === "yes" ? "up" : m.result === "no" ? "down" : null,
      open: m.openPrice ?? null,
      close: m.closePrice ?? null,
    }));
}

export interface ViewOptions {
  now?: number;
  /** Leave out the Phoenix price read (tests, or a refresh that only needs World). */
  spot?: boolean;
}

/** The whole view for one market. Throws WorldError (not-found, unavailable, upstream). */
export async function worldMarketView(ticker: string, client: WorldClient, opts: ViewOptions = {}): Promise<WorldMarketView> {
  const now = opts.now ?? Date.now();
  const served = servedEvent(ticker);
  if (!served) throw new WorldError("not-found", "Brace does not offer that World market.", 404);
  const market = await client.market(ticker);
  const mints = { yes: market.yesMint, no: market.noMint };
  const live = market.status === "active" || market.status === "";
  const round = served.kind === "round";
  // A round's history is its own life; an event market's is the last week, hourly.
  const span = round ? Math.max(60_000, Math.min(now, market.closeTime || now) - market.openTime) : 7 * 86_400_000;
  const histFrom = round ? market.openTime : now - span;
  const histTo = round ? Math.min(now, market.closeTime || now) : now;
  const resolution = round ? Math.max(5, Math.round(span / 1000 / 90)) : 3600;
  const [book, trades, history, event, past, spot] = await Promise.all([
    live ? settle(client.book(ticker)) : Promise.resolve({ yes: null, no: null }),
    settle(client.trades(ticker, mints, 40)),
    histTo > histFrom ? settle(client.marketHistory(ticker, histFrom, histTo, resolution)) : Promise.resolve([] as Point[]),
    settle(client.event(served.eventTicker)),
    served.kind === "round" ? settle(client.finalizedEvents(roundSeries(served.asset, served.windowMin), 8)) : Promise.resolve([] as WorldEvent[]),
    served.kind === "round" && opts.spot !== false && market.openTime > 0
      ? spotOver(served.asset, market.openTime, Math.min(now, market.closeTime || now))
      : Promise.resolve([] as Point[]),
  ]);
  const missing: WorldMarketView["missing"] = [];
  if (!book) missing.push("book");
  if (!trades) missing.push("trades");
  if (!history) missing.push("history");
  if (!event) missing.push("event");
  if (!past) missing.push("past");
  if (!spot) missing.push("spot");

  const src = event?.settlementSources?.find((s) => /chainlink/i.test(s.name)) ?? event?.settlementSources?.[0] ?? null;
  const base = {
    ticker,
    eventTicker: market.eventTicker || served.eventTicker,
    status: market.status,
    result: market.result === "yes" || market.result === "no" ? (market.result as Outcome) : null,
    openTime: market.openTime,
    closeTime: market.closeTime,
    closePrice: market.closePrice ?? null,
    yesBid: market.yesBid,
    yesAsk: market.yesAsk,
    noBid: market.noBid,
    noAsk: market.noAsk,
    prob: market.prob,
    volumeUsd: market.volumeUsd,
    openInterestUsd: market.openInterestUsd,
    rules: market.rules ?? [],
    settlement: src && src.url ? src : src ? { name: src.name, url: "" } : null,
    book: book ?? { yes: null, no: null },
    history: history ?? [],
    spot: spot ?? [],
    trades: trades ?? [],
    url: market.url,
    eventUrl: worldEventUrl(served.eventTicker),
    braceEventId: served.kind === "event" ? braceEventFor(served.eventTicker) : null,
    missing,
    asOf: now,
  };
  if (served.kind === "round") {
    const label = WINDOW_LABEL[served.windowMin as RoundWindow] ?? `${served.windowMin} min`;
    return {
      ...base,
      kind: "round",
      title: `${served.asset} Up or Down · ${label}`,
      question: market.title || `${served.asset} price up in the next ${label}?`,
      yesLabel: "Up",
      noLabel: "Down",
      asset: served.asset,
      windowMin: served.windowMin,
      priceToBeat: market.openPrice ?? priceFromSubtitle(market.label),
      past: pastRounds(past ?? [], now),
      siblings: [],
    };
  }
  return {
    ...base,
    kind: "event",
    title: event?.title || market.title,
    question: market.label || market.title,
    yesLabel: "Yes",
    noLabel: "No",
    asset: null,
    windowMin: null,
    priceToBeat: null,
    past: [],
    siblings: (event?.markets ?? [])
      .filter((m: WorldMarket) => m.status === "active" || m.status === "" || m.ticker === ticker)
      .map((m) => ({ ticker: m.ticker, label: m.label, prob: m.prob, yesAsk: m.yesAsk })),
  };
}

export interface DepthResult {
  ticker: string;
  outcome: Outcome;
  /** Each rung: what the next slice of money buys, at what marginal price. */
  levels: DepthLevel[];
  /** The top of World's book for this outcome, for the first row. */
  top: { ask: number | null; askQty: number | null; bid: number | null; bidQty: number | null } | null;
  asOf: number;
  /** Sizes World would not quote (no route, price impact). */
  refused: number[];
}

const depthMemo = new Map<string, { at: number; p: Promise<DepthResult> }>();
const DEPTH_TTL_MS = 5_000;

/**
 * Depth for one outcome: World's Order API priced at growing spends
 * (quote only, no wallet), turned into price levels. Cached 5 s per market
 * and outcome, so viewers share the five quotes.
 */
export function worldDepth(ticker: string, outcome: Outcome, client: WorldClient, now = Date.now()): Promise<DepthResult> {
  const key = `${ticker}:${outcome}`;
  const hit = depthMemo.get(key);
  if (hit && now - hit.at < DEPTH_TTL_MS) return hit.p;
  if (depthMemo.size > 200) depthMemo.clear();
  const p = (async (): Promise<DepthResult> => {
    if (!servedEvent(ticker)) throw new WorldError("not-found", "Brace does not offer that World market.", 404);
    const [market, book] = await Promise.all([client.market(ticker), settle(client.book(ticker))]);
    const mint = outcome === "yes" ? market.yesMint : market.noMint;
    if (!mint) throw new WorldError("not-found", "This World market is not open on-chain yet.", 404);
    const refused: number[] = [];
    const quotes = await Promise.all(
      DEPTH_SIZES.map(async (usd) => {
        try {
          const q = await client.order({ outputMint: mint, spendUsd: usd });
          return { usd: q.inAmount, contracts: q.outAmount };
        } catch (err) {
          if (err instanceof WorldError && (err.code === "unavailable" || err.code === "auth")) throw err;
          refused.push(usd);
          return null;
        }
      }),
    );
    const top = book ? (outcome === "yes" ? book.yes : book.no) : null;
    return {
      ticker,
      outcome,
      levels: depthLadder(quotes.filter((q): q is { usd: number; contracts: number } => !!q)),
      top: top ? { ask: top.ask, askQty: top.askQty, bid: top.bid, bidQty: top.bidQty } : null,
      asOf: now,
      refused: refused.sort((a, b) => a - b),
    };
  })();
  depthMemo.set(key, { at: now, p });
  p.catch(() => depthMemo.delete(key));
  return p;
}

/** The ticker of the live round in a window (for rolling links like /world/sol-15m). */
export async function liveRoundTicker(asset: string, windowMin: number, client: WorldClient, now = Date.now()): Promise<string | null> {
  const board = await client.rounds(asset, now);
  return board.rounds.find((r) => r.windowMin === windowMin)?.ticker ?? null;
}
