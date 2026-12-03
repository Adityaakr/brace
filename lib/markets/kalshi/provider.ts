/**
 * Kalshi, read-only, through the public trade API v2 (no key).
 *
 * IO strategy: Kalshi tickers are predictable from the calendar
 * (KXFEDDECISION-26DEC, KXPAYROLLS-26NOV, KXSOLD-26DEC0409), so each lookup
 * first asks for the exact event (one small call) and only falls back to a
 * series listing when the guess misses. Ladders carry up to 300 strikes per
 * hourly event; they are trimmed to strikes near the money before caching.
 *
 * Buying is not routed through Brace: Kalshi accounts are per person and
 * Kalshi restricts 55 jurisdictions. Where the user is allowed, the ticket
 * deep-links to the market on kalshi.com (execution mode "external").
 */
import { HttpClient, UpstreamError } from "../http";
import type { Meter } from "../metrics";
import { midProb, type BookLevel, type Contract, type Orderbook, type PriceLadder, type Ticket, type VenueStatus } from "../types";
import { nextEtHour, toEt, yyMon, yyMonDdHh, yyMonLastDay } from "../time";
import type { EventContracts, ExecuteContext, ExecutionPlan, SlateEventRef, VenueProvider } from "../venue";
import { kalshiOrderFee } from "./fees";
import {
  kalshiUrl,
  parseEventsList,
  parseMarketsList,
  parseOrderbook,
  parseSeries,
  parseSingleEvent,
  type KalshiEvent,
  type KalshiSeriesFees,
} from "./parse";

export const KALSHI_BASE = "https://api.elections.kalshi.com/trade-api/v2";

/** Slate event kinds → Kalshi series, and which month the ticker names. */
const EVENT_SERIES: Partial<Record<SlateEventRef["kind"], { series: string; monthOffset: number; unit: string | null }>> = {
  // The jobs report released in month M covers month M-1: KXPAYROLLS-26NOV releases Dec 4.
  jobs: { series: "KXPAYROLLS", monthOffset: -1, unit: "jobs" },
  // CPI released in month M covers M-1: KXCPIYOY-26NOV releases Dec 10.
  cpi: { series: "KXCPIYOY", monthOffset: -1, unit: "%" },
  // Fed decision tickers name the meeting month.
  fomc: { series: "KXFEDDECISION", monthOffset: 0, unit: null },
  "fomc-presser": { series: "KXFEDDECISION", monthOffset: 0, unit: null },
};

/** Asset → hourly/daily "above K at expiry" ladder series, and monthly touch series. */
const ASSET_SERIES: Record<string, { ladder: string; low: string; high: string }> = {
  SOL: { ladder: "KXSOLD", low: "KXSOLMINMON", high: "KXSOLMAXMON" },
  BTC: { ladder: "KXBTCD", low: "KXBTCMINMON", high: "KXBTCMAXMON" },
  ETH: { ladder: "KXETHD", low: "KXETHMINMON", high: "KXETHMAXMON" },
};

/** Keep ladder strikes within this fraction of the median; the rest are never quoted. */
const LADDER_BAND = 0.25;

export interface KalshiOptions {
  base?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  http?: HttpClient;
}

export class KalshiProvider implements VenueProvider {
  readonly id = "kalshi" as const;
  readonly http: HttpClient;
  private readonly base: string;
  private readonly now: () => number;

  constructor(opts: KalshiOptions = {}) {
    this.base = opts.base ?? KALSHI_BASE;
    this.now = opts.now ?? Date.now;
    this.http =
      opts.http ??
      new HttpClient({ host: "kalshi", fetchImpl: opts.fetchImpl, now: this.now, timeoutMs: 5000, retries: 2 });
  }

  status(): VenueStatus {
    return this.http.down
      ? { venue: "kalshi", state: "down", execution: "external", note: "Kalshi is not answering; showing the last prices we have." }
      : {
          venue: "kalshi",
          state: "live",
          execution: "external",
          note: "Live public prices. Buying happens on your own Kalshi account where Kalshi allows it.",
        };
  }

  // ---- raw reads -----------------------------------------------------------

  /** One event with its markets; null on 404. */
  async event(eventTicker: string, meter?: Meter): Promise<KalshiEvent | null> {
    try {
      return await this.http.json({
        url: `${this.base}/events/${encodeURIComponent(eventTicker)}?with_nested_markets=true`,
        ttlMs: 15_000,
        staleMs: 10 * 60_000,
        parse: parseSingleEvent,
        meter,
      });
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 404) return null;
      throw err;
    }
  }

  /** Open events of a series, without markets (small). */
  async openEvents(series: string, meter?: Meter): Promise<KalshiEvent[]> {
    const r = await this.http.json({
      url: `${this.base}/events?series_ticker=${series}&status=open&limit=200`,
      ttlMs: 60_000,
      staleMs: 30 * 60_000,
      parse: parseEventsList,
      meter,
    });
    return r.events;
  }

  async series(series: string, meter?: Meter): Promise<KalshiSeriesFees> {
    return this.http.json({
      url: `${this.base}/series/${series}`,
      ttlMs: 6 * 3_600_000,
      parse: parseSeries,
      meter,
    });
  }

  async orderbook(ticker: string, meter?: Meter): Promise<Orderbook> {
    const asOf = this.now();
    return this.http.json({
      url: `${this.base}/markets/${encodeURIComponent(ticker)}/orderbook?depth=20`,
      ttlMs: 4_000,
      staleMs: 60_000,
      parse: (raw) => parseOrderbook(raw, ticker, asOf),
      meter,
    });
  }

  takerFee(fills: BookLevel[]): number {
    return kalshiOrderFee(fills);
  }

  // ---- slate events -------------------------------------------------------

  async eventContracts(ev: SlateEventRef, meter?: Meter): Promise<EventContracts | null> {
    const map = EVENT_SERIES[ev.kind];
    if (!map) return null;
    // Guess the exact ticker first; fall back to the series listing.
    const guess = `${map.series}-${yyMon(ev.releaseAt, map.monthOffset)}`;
    let event = await this.event(guess, meter);
    if (!event || !matchesRelease(event, ev.releaseAt)) {
      // One listing of every open market in the series (not one call per event).
      const { markets } = await this.http.json({
        url: `${this.base}/markets?series_ticker=${map.series}&status=open&limit=1000`,
        ttlMs: 30_000,
        staleMs: 30 * 60_000,
        parse: parseMarketsList,
        meter,
      });
      const byEvent = new Map<string, Contract[]>();
      for (const m of markets) {
        const list = byEvent.get(m.eventTicker) ?? [];
        list.push(m);
        byEvent.set(m.eventTicker, list);
      }
      event = null;
      for (const [eventTicker, ms] of byEvent) {
        const candidate: KalshiEvent = {
          eventTicker,
          seriesTicker: map.series,
          title: ms[0]?.title ?? eventTicker,
          subTitle: "",
          strikeDate: 0,
          mutuallyExclusive: false,
          markets: ms,
        };
        if (matchesRelease(candidate, ev.releaseAt)) {
          event = candidate;
          break;
        }
      }
    }
    if (!event || event.markets.length === 0) return null;
    const ladder = event.markets.every((m) => m.strike.type === "greater" && m.strike.floor !== null);
    const contracts = ladder
      ? [...event.markets].sort((a, b) => (a.strike.floor ?? 0) - (b.strike.floor ?? 0))
      : [...event.markets].sort((a, b) => hawkishness(a.ticker) - hawkishness(b.ticker));
    return {
      venue: "kalshi",
      eventTicker: event.eventTicker,
      title: event.title,
      shape: ladder ? "ladder" : "categorical",
      contracts,
      unit: map.unit,
      url: kalshiUrl(event.seriesTicker),
    };
  }

  // ---- price ladders ------------------------------------------------------

  /**
   * The price ladder with the earliest *trading* expiry at or after `after`.
   * Hourly events (KXSOLD-26DEC0409) open one hour before they expire, so
   * close to a release the hourly ladder is the tightest cover; earlier, the
   * 5pm ET daily ladder of the same day is used.
   */
  async priceLadder(asset: string, after: number, meter?: Meter): Promise<PriceLadder | null> {
    const s = ASSET_SERIES[asset];
    if (!s) return null;
    const tryTickers: string[] = [];
    const h = nextEtHour(after);
    tryTickers.push(`${s.ladder}-${yyMonDdHh(h.year, h.month, h.day, h.hour)}`);
    if (h.hour < 17) tryTickers.push(`${s.ladder}-${yyMonDdHh(h.year, h.month, h.day, 17)}`);
    else {
      const next = toEt(after + 86_400_000);
      tryTickers.push(`${s.ladder}-${yyMonDdHh(next.year, next.month, next.day, 17)}`);
    }
    for (const t of tryTickers) {
      const ev = await this.ladderEvent(t, meter);
      if (ev) return toLadder(asset, ev, this.now());
    }
    // Fallback: whatever open ladder expires first after `after`.
    const open = await this.openEvents(s.ladder, meter);
    const next = open
      .filter((e) => e.strikeDate >= after)
      .sort((a, b) => a.strikeDate - b.strikeDate)
      .find((e) => !tryTickers.includes(e.eventTicker));
    if (!next) return null;
    const ev = await this.ladderEvent(next.eventTicker, meter);
    return ev ? toLadder(asset, ev, this.now()) : null;
  }

  /**
   * The trading markets of a ladder event, trimmed to strikes within
   * LADDER_BAND of the money before caching. Reads `/markets?status=open`:
   * a ladder that is listed but not trading yet answers with ~30 bytes instead
   * of the full event (~540 KB for an hourly SOL event with 300 strikes).
   * An empty answer is cached until the next top of the hour, when hourly
   * ladders open.
   */
  private async ladderEvent(eventTicker: string, meter?: Meter): Promise<KalshiEvent | null> {
    const ev = await this.http.json<KalshiEvent>({
      url: `${this.base}/markets?event_ticker=${encodeURIComponent(eventTicker)}&status=open&limit=1000`,
      key: `ladder:${eventTicker}`,
      ttlMs: 10_000,
      ttlFor: (e) => {
        if (e.markets.length) return 10_000;
        const toHour = 3_600_000 - (this.now() % 3_600_000);
        return Math.max(5_000, Math.min(toHour, 10 * 60_000));
      },
      staleMs: 5 * 60_000,
      parse: (raw) =>
        trimLadder({
          eventTicker,
          seriesTicker: eventTicker.split("-")[0],
          title: eventTicker,
          subTitle: "",
          strikeDate: 0,
          mutuallyExclusive: false,
          markets: parseMarketsList(raw).markets,
        }),
      meter,
    });
    return ev.markets.length ? ev : null;
  }

  // ---- touch contracts ----------------------------------------------------

  async touchContracts(asset: string, at: number, meter?: Meter): Promise<Contract[]> {
    const s = ASSET_SERIES[asset];
    if (!s) return [];
    const suffix = `${asset}-${yyMonLastDay(at)}`;
    const [low, high] = await Promise.all([
      this.event(`${s.low}-${suffix}`, meter).catch(() => null),
      this.event(`${s.high}-${suffix}`, meter).catch(() => null),
    ]);
    return [...(low?.markets ?? []), ...(high?.markets ?? [])].filter((m) => m.status === "active");
  }

  // ---- execution ----------------------------------------------------------

  async prepareExecution(ticket: Ticket, ctx: ExecuteContext): Promise<ExecutionPlan> {
    const slip = ctx.slippageBps / 10_000;
    return {
      mode: "external",
      venue: "kalshi",
      url: ticket.legs[0]?.url ?? "https://kalshi.com",
      legs: ticket.legs.map((l) => ({
        ticker: l.marketTicker,
        side: l.side,
        contracts: l.contracts,
        limitPrice: Math.min(0.99, Math.round((l.worstPrice + slip) * 100) / 100),
      })),
    };
  }
}

/** An event "matches" a release when its markets close within 36h before to 1h after it. */
function matchesRelease(e: KalshiEvent, releaseAt: number): boolean {
  const close = e.markets[0]?.closeTime ?? 0;
  return close >= releaseAt - 36 * 3_600_000 && close <= releaseAt + 3_600_000;
}

/**
 * Order Fed outcomes dovish → hawkish from the ticker suffix:
 * C26 (cut >25) < C25 < H0 (hold) < H25 < H26 (hike >25).
 */
export function hawkishness(ticker: string): number {
  const m = /-(C|H)(\d+)$/.exec(ticker);
  if (!m) return 0;
  const bp = Number(m[2]);
  return m[1] === "C" ? -bp : bp;
}

function trimLadder(ev: KalshiEvent): KalshiEvent {
  const strikes = ev.markets.filter((m) => m.strike.floor !== null);
  if (strikes.length < 40) return ev;
  // Median ≈ the strike whose YES mid is nearest 0.5.
  let best = strikes[0];
  for (const m of strikes) if (Math.abs(midProb(m) - 0.5) < Math.abs(midProb(best) - 0.5)) best = m;
  const mid = best.strike.floor ?? 0;
  const lo = mid * (1 - LADDER_BAND);
  const hi = mid * (1 + LADDER_BAND);
  return { ...ev, markets: strikes.filter((m) => (m.strike.floor ?? 0) >= lo && (m.strike.floor ?? 0) <= hi) };
}

/** Build a monotone survival curve P(above K) and its implied median and log-sd. */
export function toLadder(asset: string, ev: KalshiEvent, fetchedAt: number): PriceLadder {
  const sorted = ev.markets
    .filter((m) => m.strike.floor !== null && m.strike.type === "greater")
    .sort((a, b) => (a.strike.floor ?? 0) - (b.strike.floor ?? 0));
  // Enforce non-increasing P(above) by a running minimum from the left.
  let run = 1;
  const points = sorted.map((m) => {
    run = Math.min(run, midProb(m));
    return { strike: m.strike.floor ?? 0, pAbove: run, contract: m };
  });
  const q = (p: number): number | null => quantileAbove(points, p);
  const median = q(0.5);
  const p16 = q(0.84);
  const p84 = q(0.16);
  const impliedLogSd = p16 && p84 && p16 > 0 ? (Math.log(p84) - Math.log(p16)) / 2 : null;
  return {
    venue: "kalshi",
    asset,
    eventTicker: ev.eventTicker,
    expiry: sorted[0]?.closeTime ?? 0,
    points,
    median,
    impliedLogSd,
    fetchedAt,
  };
}

/** The strike where P(above) crosses `p`, linearly interpolated. */
function quantileAbove(points: { strike: number; pAbove: number }[], p: number): number | null {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.pAbove >= p && b.pAbove <= p) {
      if (a.pAbove === b.pAbove) return (a.strike + b.strike) / 2;
      return a.strike + ((a.pAbove - p) / (a.pAbove - b.pAbove)) * (b.strike - a.strike);
    }
  }
  return null;
}
