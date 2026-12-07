/**
 * World Up/Down rounds: the markets Brace trades on World.
 *
 * World runs a binary round per asset per window, back to back, around the
 * clock: "will SOL close this 5-minute / 15-minute / 1-hour window at or
 * above where it opened?" (docs.world.xyz, Variant 1: Up/Down). YES ("Up")
 * wins when close >= open. BTC, ETH, SOL, HYPE and XRP settle on a Chainlink
 * Data Streams 60-second average (TWAP), not a single tick.
 *
 *   series  WX{ASSET}{N}M          WXSOL15M
 *   event   {series}-{YYMMMDDHHMM} WXSOL15M-26DEC072315
 *   market  {event}-{N}            WXSOL15M-26DEC072315-15
 *
 * Pure and client-safe: no env, no key, no fetch.
 */
import type { WorldEvent, WorldMarket } from "./types";

/** Assets World runs Up/Down rounds on, in Brace's display order. */
export const ROUND_ASSETS = ["SOL", "BTC", "ETH", "HYPE", "XRP"] as const;
export type RoundAsset = (typeof ROUND_ASSETS)[number];

/** Round lengths World lists, minutes. */
export const ROUND_WINDOWS = [5, 15, 60] as const;
export type RoundWindow = (typeof ROUND_WINDOWS)[number];

export const roundSeries = (asset: string, windowMin: number) => `WX${asset.toUpperCase()}${windowMin}M`;

export const WINDOW_LABEL: Record<RoundWindow, string> = { 5: "5 min", 15: "15 min", 60: "1 hour" };

/** "SOL-PERP" / "sol" → "SOL"; null when World runs no rounds for it. */
export function roundAsset(symbol: string): RoundAsset | null {
  const a = symbol.toUpperCase().replace(/[-_/]?(PERP|USD|USDC)$/, "");
  return (ROUND_ASSETS as readonly string[]).includes(a) ? (a as RoundAsset) : null;
}

/** One live round, the shape the World card renders and the stream updates. */
export interface UpDownRound {
  asset: string;
  windowMin: number;
  ticker: string;
  eventTicker: string;
  openTime: number;
  closeTime: number;
  /** Chainlink open the close must beat, USD; null until World publishes it. */
  priceToBeat: number | null;
  yesBid: number | null;
  yesAsk: number | null;
  noBid: number | null;
  noAsk: number | null;
  /** Up probability: mid of World's book (null without quotes). */
  up: number | null;
  volumeUsd: number;
  openInterestUsd: number;
  /** World's settlement source for the round, e.g. Chainlink's SOL/USD 60 s TWAP stream. */
  settlement: { name: string; url: string } | null;
  url: string;
}

export interface UpDownBoard {
  asset: string;
  asOf: number;
  rounds: UpDownRound[];
}

export function toRound(asset: string, windowMin: number, ev: Pick<WorldEvent, "settlementSources">, m: WorldMarket): UpDownRound {
  const src = ev.settlementSources?.find((s) => /chainlink/i.test(s.name)) ?? ev.settlementSources?.[0] ?? null;
  return {
    asset,
    windowMin,
    ticker: m.ticker,
    eventTicker: m.eventTicker,
    openTime: m.openTime,
    closeTime: m.closeTime,
    priceToBeat: m.openPrice ?? priceFromSubtitle(m.label),
    yesBid: m.yesBid,
    yesAsk: m.yesAsk,
    noBid: m.noBid,
    noAsk: m.noAsk,
    up: m.prob,
    volumeUsd: m.volumeUsd,
    openInterestUsd: m.openInterestUsd,
    settlement: src,
    url: m.url,
  };
}

/** "Price to beat: $59.39" → 59.39 (the subtitle World shows when metadata is missing). */
export function priceFromSubtitle(s: string): number | null {
  const m = /\$\s*([\d,]+(?:\.\d+)?)/.exec(s);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * The round open right now in one window's listing: open at `now` and not
 * yet closed. World lists the next round shortly before it opens, so this is
 * the latest-opening one whose window holds `now`.
 */
export function currentRound(markets: WorldMarket[], now: number): WorldMarket | null {
  const live = markets.filter((m) => (m.status === "active" || m.status === "") && m.openTime <= now && m.closeTime > now);
  return live.sort((a, b) => b.openTime - a.openTime)[0] ?? null;
}

/** Rounds from the per-window listings, shortest window first. */
export function boardFrom(asset: string, byWindow: { windowMin: number; events: WorldEvent[] }[], now: number): UpDownBoard {
  const rounds: UpDownRound[] = [];
  for (const { windowMin, events } of [...byWindow].sort((a, b) => a.windowMin - b.windowMin)) {
    const pairs = events.flatMap((ev) => ev.markets.map((m) => ({ ev, m })));
    const cur = currentRound(
      pairs.map((p) => p.m),
      now,
    );
    if (!cur) continue;
    const ev = pairs.find((p) => p.m.ticker === cur.ticker)!.ev;
    rounds.push(toRound(asset, windowMin, ev, cur));
  }
  return { asset, asOf: now, rounds };
}

/** One `world_prices` websocket tick, as Brace relays it to the browser. */
export interface PriceTick {
  ticker: string;
  yesBid: number | null;
  yesAsk: number | null;
  noBid: number | null;
  noAsk: number | null;
  /** World's own YES % from both books, when it sends one. */
  pct: number | null;
  /** Unix ms of World's observation (or Brace's receipt). */
  at: number;
}

const p01 = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 && n < 1 ? n : null;
};

/** World's websocket message → a tick; null for anything that is not a price update. */
export function parseTick(raw: unknown, now = Date.now()): PriceTick | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.channel !== "world_prices" || typeof o.market_ticker !== "string" || !o.market_ticker) return null;
  const ts = typeof o.timestamp === "number" && o.timestamp > 0 ? o.timestamp * 1000 : now;
  return {
    ticker: o.market_ticker,
    yesBid: p01(o.yes_bid),
    yesAsk: p01(o.yes_ask),
    noBid: p01(o.no_bid),
    noAsk: p01(o.no_ask),
    pct: p01(o.percentage),
    at: ts,
  };
}

/** A round with a tick applied: World's two-book % when sent, else the book mid. */
export function applyTick(r: UpDownRound, t: PriceTick): UpDownRound {
  const next = { ...r, yesBid: t.yesBid, yesAsk: t.yesAsk, noBid: t.noBid, noAsk: t.noAsk };
  const mid =
    t.yesBid !== null && t.yesAsk !== null
      ? (t.yesBid + t.yesAsk) / 2
      : t.noBid !== null && t.noAsk !== null
        ? 1 - (t.noBid + t.noAsk) / 2
        : (t.yesAsk ?? t.yesBid ?? null);
  next.up = t.pct ?? mid ?? r.up;
  return next;
}

/** "Chainlink SOL/USD 60-second average": the settlement line every World card shows. */
export function settlementLine(asset: string): string {
  return `Settles on the Chainlink ${asset}/USD 60-second average (Data Streams)`;
}
