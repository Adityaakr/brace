/**
 * Parsers from Kalshi's public trade API v2 JSON to Brace's normalised shapes.
 *
 * Kalshi sends prices as dollar strings ("0.9400") and sizes as fixed-point
 * strings ("509837.37"). Parsers are defensive: a missing or malformed field
 * becomes 0 / null instead of throwing, and a body without the expected
 * top-level array throws (so the HTTP layer reports a shape change).
 */
import type { BookLevel, Contract, Orderbook } from "../types";

type Raw = Record<string, unknown>;

const num = (v: unknown): number => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string" && v !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
};

const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : num(v));
/** Kalshi writes "$65 or above" as floor_strike 64.9999; strikes are quoted to the cent. */
const strikeOrNull = (v: unknown): number | null => {
  const n = numOrNull(v);
  return n === null ? null : Math.round(n * 100) / 100;
};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const time = (v: unknown): number => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : 0;
};

export const seriesOf = (eventTicker: string): string => eventTicker.split("-")[0] ?? eventTicker;

export const kalshiUrl = (seriesTicker: string): string =>
  `https://kalshi.com/markets/${seriesTicker.toLowerCase()}`;

function strikeType(v: unknown): Contract["strike"]["type"] {
  const s = str(v);
  if (s === "greater" || s === "greater_or_equal") return "greater";
  if (s === "less" || s === "less_or_equal") return "less";
  if (s === "between") return "between";
  return "custom";
}

export function parseMarket(m: Raw): Contract {
  const eventTicker = str(m.event_ticker);
  const series = seriesOf(eventTicker);
  return {
    venue: "kalshi",
    ticker: str(m.ticker),
    eventTicker,
    seriesTicker: series,
    title: str(m.title),
    yesLabel: str(m.yes_sub_title) || str(m.subtitle),
    noLabel: str(m.no_sub_title),
    yesBid: num(m.yes_bid_dollars),
    yesAsk: num(m.yes_ask_dollars),
    yesAskSize: num(m.yes_ask_size_fp),
    noBid: num(m.no_bid_dollars),
    noAsk: num(m.no_ask_dollars),
    lastPrice: num(m.last_price_dollars),
    volume: num(m.volume_fp),
    openInterest: num(m.open_interest_fp),
    openTime: time(m.open_time),
    closeTime: time(m.close_time),
    status: str(m.status),
    strike: { type: strikeType(m.strike_type), floor: strikeOrNull(m.floor_strike), cap: strikeOrNull(m.cap_strike) },
    url: kalshiUrl(series),
  };
}

export interface KalshiEvent {
  eventTicker: string;
  seriesTicker: string;
  title: string;
  subTitle: string;
  /** strike_date when present (ladders), else 0. */
  strikeDate: number;
  mutuallyExclusive: boolean;
  markets: Contract[];
}

export function parseEvent(e: Raw, markets: Raw[] | undefined): KalshiEvent {
  const eventTicker = str(e.event_ticker);
  return {
    eventTicker,
    seriesTicker: str(e.series_ticker) || seriesOf(eventTicker),
    title: str(e.title),
    subTitle: str(e.sub_title),
    strikeDate: time(e.strike_date),
    mutuallyExclusive: e.mutually_exclusive === true,
    markets: (markets ?? (Array.isArray(e.markets) ? (e.markets as Raw[]) : [])).map(parseMarket),
  };
}

function asObj(raw: unknown, what: string): Raw {
  if (!raw || typeof raw !== "object") throw new Error(`expected an object for ${what}`);
  return raw as Raw;
}

function asArr(v: unknown, what: string): Raw[] {
  if (!Array.isArray(v)) throw new Error(`expected an array at ${what}`);
  return v as Raw[];
}

/** GET /events?...&with_nested_markets=true */
export function parseEventsList(raw: unknown): { events: KalshiEvent[]; cursor: string } {
  const o = asObj(raw, "events list");
  return { events: asArr(o.events, "events").map((e) => parseEvent(e, undefined)), cursor: str(o.cursor) };
}

/** GET /events/{ticker}?with_nested_markets=true (markets may be top-level or nested). */
export function parseSingleEvent(raw: unknown): KalshiEvent {
  const o = asObj(raw, "event");
  const e = asObj(o.event, "event.event");
  const markets = Array.isArray(o.markets) && o.markets.length ? (o.markets as Raw[]) : undefined;
  return parseEvent(e, markets);
}

/** GET /markets?... */
export function parseMarketsList(raw: unknown): { markets: Contract[]; cursor: string } {
  const o = asObj(raw, "markets list");
  return { markets: asArr(o.markets, "markets").map(parseMarket), cursor: str(o.cursor) };
}

function levels(v: unknown): BookLevel[] {
  if (!Array.isArray(v)) return [];
  const out: BookLevel[] = [];
  for (const row of v) {
    if (!Array.isArray(row)) continue;
    const price = num(row[0]);
    const size = num(row[1]);
    if (price > 0 && price < 1 && size > 0) out.push({ price, size });
  }
  return out;
}

/**
 * GET /markets/{ticker}/orderbook. Kalshi returns resting bids on each side,
 * ascending by price. A NO bid at q is a YES offer at 1 - q (and vice versa),
 * so the executable asks are the other side's bids, mirrored, best first.
 */
export function parseOrderbook(raw: unknown, marketTicker: string, asOf: number): Orderbook {
  const o = asObj(raw, "orderbook");
  const ob = (o.orderbook_fp ?? o.orderbook) as Raw | undefined;
  const yesBids = levels(ob?.yes_dollars ?? ob?.yes);
  const noBids = levels(ob?.no_dollars ?? ob?.no);
  const mirror = (bids: BookLevel[]): BookLevel[] =>
    bids
      .map((l) => ({ price: Math.round((1 - l.price) * 10_000) / 10_000, size: l.size }))
      .sort((a, b) => a.price - b.price);
  return { venue: "kalshi", marketTicker, yesAsks: mirror(noBids), noAsks: mirror(yesBids), asOf };
}

export interface KalshiSeriesFees {
  feeType: string;
  feeMultiplier: number;
}

export function parseSeries(raw: unknown): KalshiSeriesFees {
  const o = asObj(raw, "series");
  const s = asObj(o.series, "series.series");
  return { feeType: str(s.fee_type) || "quadratic", feeMultiplier: num(s.fee_multiplier) || 1 };
}
