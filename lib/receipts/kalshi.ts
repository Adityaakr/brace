/**
 * Kalshi public REST, read-only and keyless: "where the market prices this
 * event". Information only: Brace never routes orders to Kalshi, and Kalshi
 * contracts are not available in many jurisdictions (including the US for
 * some products, and India).
 *
 * Raw Kalshi market objects are verbose (~2.5 KB each, a SOL hourly ladder is
 * 300 of them), so everything here reduces them to compact summaries before
 * they are stored or sent to a browser.
 */
import { fetchJson, type IoStats } from "./io";

export const KALSHI_API = "https://api.elections.kalshi.com/trade-api/v2";
export const KALSHI_NOTE =
  "Information only. Prices from Kalshi's public API; not purchasable through Brace and not available in restricted jurisdictions.";

/** Series Brace reads, by role. */
export const KALSHI_SERIES = {
  payrolls: "KXPAYROLLS",
  fed: "KXFEDDECISION",
  cpi: "KXCPIYOY",
  solHourly: "KXSOLD",
  btcHourly: "KXBTCD",
} as const;

export interface KalshiMarketRaw {
  ticker: string;
  event_ticker: string;
  title?: string;
  yes_sub_title?: string;
  subtitle?: string;
  strike_type?: string;
  floor_strike?: number | null;
  cap_strike?: number | null;
  yes_bid_dollars?: string;
  yes_ask_dollars?: string;
  last_price_dollars?: string;
  close_time: string;
  status?: string;
  volume_fp?: string;
  open_interest_fp?: string;
}

export interface KalshiEventRaw {
  event_ticker: string;
  series_ticker?: string;
  title?: string;
  sub_title?: string;
  strike_date?: string;
  markets?: KalshiMarketRaw[];
}

export interface OutcomeQuote {
  label: string;
  ticker: string;
  yesBid: number | null;
  yesAsk: number | null;
  mid: number | null;
  last: number | null;
}

export interface LadderPoint {
  strike: number;
  /** Probability the underlying settles above the strike (monotone-cleaned). */
  pAbove: number;
  spread: number | null;
}

export interface LadderSummary {
  points: LadderPoint[];
  /** Strikes with a two-sided quote. */
  quoted: number;
  median: number | null;
  q16: number | null;
  q84: number | null;
  /** Implied SD of the log move to close, from the 16th/84th percentiles. */
  sdLog: number | null;
}

export interface MarketOdds {
  series: string;
  eventTicker: string;
  title: string;
  closeTime: string;
  url: string;
  kind: "outcomes" | "ladder";
  outcomes?: OutcomeQuote[];
  ladder?: LadderSummary;
  volume: number;
  fetchedAt: string;
  note: string;
}

export async function fetchSeriesEvents(
  series: string,
  opts: { stats?: IoStats; fetchImpl?: typeof fetch; base?: string; revalidate?: number } = {},
): Promise<KalshiEventRaw[]> {
  const base = opts.base ?? KALSHI_API;
  const url = `${base}/events?series_ticker=${encodeURIComponent(series)}&status=open&with_nested_markets=true&limit=200`;
  const res = await fetchJson<{ events?: KalshiEventRaw[] }>(url, {
    stats: opts.stats,
    fetchImpl: opts.fetchImpl,
    // Kalshi resets connections under bursts; be patient.
    retries: 4,
    backoffMs: 400,
    init: { next: { revalidate: opts.revalidate ?? 60 } },
  });
  return res.events ?? [];
}

/**
 * The event whose markets close first at or after `releaseMs - graceMs`.
 * Payrolls close a minute before the print; hourly ladders close at the top
 * of the hour that contains it.
 */
export function pickEventForRelease(
  events: readonly KalshiEventRaw[],
  releaseMs: number,
  graceMs = 10 * 60_000,
): KalshiEventRaw | null {
  let best: KalshiEventRaw | null = null;
  let bestClose = Infinity;
  for (const e of events) {
    const close = eventCloseMs(e);
    if (close === null || close < releaseMs - graceMs) continue;
    if (close < bestClose) {
      best = e;
      bestClose = close;
    }
  }
  return best;
}

export function eventCloseMs(e: KalshiEventRaw): number | null {
  let min: number | null = null;
  for (const m of e.markets ?? []) {
    const t = Date.parse(m.close_time);
    if (Number.isFinite(t) && (min === null || t < min)) min = t;
  }
  return min;
}

const num = (s: string | undefined | null): number | null => {
  if (s === undefined || s === null || s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export function quoteOf(m: KalshiMarketRaw): OutcomeQuote {
  const yesBid = num(m.yes_bid_dollars);
  const yesAsk = num(m.yes_ask_dollars);
  const last = num(m.last_price_dollars);
  let mid: number | null = null;
  if (yesBid !== null && yesAsk !== null && yesAsk > 0) mid = (yesBid + yesAsk) / 2;
  else if (last !== null) mid = last;
  return {
    label: m.yes_sub_title || m.subtitle || m.ticker,
    ticker: m.ticker,
    yesBid,
    yesAsk,
    mid,
    last,
  };
}

/**
 * Turn a strike ladder ("above K" or "below K" contracts) into a monotone
 * survival curve and implied quantiles. Pool-adjacent-violators keeps
 * P(above K) non-increasing in K, which thin books routinely violate.
 */
export function summariseLadder(markets: readonly KalshiMarketRaw[]): LadderSummary {
  const raw: Array<{ strike: number; p: number; spread: number | null; quoted: boolean }> = [];
  for (const m of markets) {
    const q = quoteOf(m);
    if (q.mid === null) continue;
    const quoted = q.yesBid !== null && q.yesAsk !== null && q.yesBid > 0 && q.yesAsk > 0 && q.yesAsk < 1;
    const spread = q.yesBid !== null && q.yesAsk !== null ? q.yesAsk - q.yesBid : null;
    if (m.strike_type === "greater" || m.strike_type === "greater_or_equal") {
      if (typeof m.floor_strike === "number") raw.push({ strike: m.floor_strike, p: q.mid, spread, quoted });
    } else if (m.strike_type === "less" || m.strike_type === "less_or_equal") {
      if (typeof m.cap_strike === "number") raw.push({ strike: m.cap_strike, p: 1 - q.mid, spread, quoted });
    }
  }
  raw.sort((a, b) => a.strike - b.strike);
  const cleaned = isotonicNonIncreasing(raw.map((r) => r.p));
  const points: LadderPoint[] = raw.map((r, i) => ({
    strike: r.strike,
    pAbove: round4(cleaned[i] as number),
    spread: r.spread === null ? null : round4(r.spread),
  }));
  const median = quantileAbove(points, 0.5);
  const q16 = quantileAbove(points, 0.84); // 84% above => 16th percentile
  const q84 = quantileAbove(points, 0.16);
  const sdLog = q16 !== null && q84 !== null && q16 > 0 && q84 > q16 ? (Math.log(q84) - Math.log(q16)) / 2 : null;
  return { points, quoted: raw.filter((r) => r.quoted).length, median, q16, q84, sdLog };
}

/** Strike at which P(above) crosses `target`, linearly interpolated. */
export function quantileAbove(points: readonly LadderPoint[], target: number): number | null {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as LadderPoint;
    const b = points[i] as LadderPoint;
    if (a.pAbove >= target && b.pAbove <= target) {
      if (a.pAbove === b.pAbove) return (a.strike + b.strike) / 2;
      const t = (a.pAbove - target) / (a.pAbove - b.pAbove);
      return a.strike + t * (b.strike - a.strike);
    }
  }
  return null;
}

function isotonicNonIncreasing(ys: readonly number[]): number[] {
  // Pool adjacent violators on the reversed sequence (non-decreasing fit).
  const rev = [...ys].reverse();
  const blocks: Array<{ sum: number; n: number }> = [];
  for (const y of rev) {
    blocks.push({ sum: y, n: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1] as { sum: number; n: number };
      const prev = blocks[blocks.length - 2] as { sum: number; n: number };
      if (prev.sum / prev.n <= last.sum / last.n) break;
      prev.sum += last.sum;
      prev.n += last.n;
      blocks.pop();
    }
  }
  const out: number[] = [];
  for (const b of blocks) for (let i = 0; i < b.n; i++) out.push(b.sum / b.n);
  return out.reverse();
}

/**
 * Jump size implied by an hourly ladder that spans a release: the ladder's
 * total log-move variance minus the diffusion the model already expects over
 * the same horizon. Returns null when the ladder is too thin to trust.
 */
export function impliedJumpSd(
  ladder: LadderSummary,
  minutesToClose: number,
  volAnnual: number,
  minQuoted = 4,
): number | null {
  if (ladder.sdLog === null || ladder.quoted < minQuoted || minutesToClose <= 0) return null;
  const diffusionVar = volAnnual ** 2 * (minutesToClose / (365 * 24 * 60));
  const jumpVar = ladder.sdLog ** 2 - diffusionVar;
  return jumpVar > 0 ? Math.sqrt(jumpVar) : 0;
}

export function summariseEvent(series: string, e: KalshiEventRaw, kind: "outcomes" | "ladder", now = Date.now()): MarketOdds {
  const markets = (e.markets ?? []).filter((m) => !m.status || m.status === "active" || m.status === "open");
  const closeMs = eventCloseMs(e);
  const volume = markets.reduce((s, m) => s + (num(m.volume_fp) ?? 0), 0);
  const base: MarketOdds = {
    series,
    eventTicker: e.event_ticker,
    title: e.title ?? e.event_ticker,
    closeTime: closeMs === null ? "" : new Date(closeMs).toISOString(),
    url: `https://kalshi.com/markets/${series.toLowerCase()}`,
    kind,
    volume: Math.round(volume),
    fetchedAt: new Date(now).toISOString(),
    note: KALSHI_NOTE,
  };
  if (kind === "ladder") return { ...base, ladder: summariseLadder(markets) };
  const outcomes = markets.map(quoteOf).sort((a, b) => (b.mid ?? 0) - (a.mid ?? 0));
  return { ...base, outcomes };
}

/** Which Kalshi series speak to a Brace event kind, and how to read each. */
export function seriesForEvent(kind: string): Array<{ series: string; kind: "outcomes" | "ladder" }> {
  const ladders = [
    { series: KALSHI_SERIES.solHourly, kind: "ladder" as const },
    { series: KALSHI_SERIES.btcHourly, kind: "ladder" as const },
  ];
  switch (kind) {
    case "jobs":
    case "nfp":
    case "payrolls":
      return [{ series: KALSHI_SERIES.payrolls, kind: "ladder" }, ...ladders];
    case "fed":
    case "fomc":
      return [{ series: KALSHI_SERIES.fed, kind: "outcomes" }, ...ladders];
    case "cpi":
      return [{ series: KALSHI_SERIES.cpi, kind: "ladder" }, ...ladders];
    default:
      return ladders;
  }
}

/**
 * Fetch and summarise every Kalshi market relevant to one release. Series are
 * fetched sequentially: Kalshi resets connections under parallel bursts, and
 * five calls is well inside a cron's budget.
 */
export async function marketOddsForRelease(
  eventKind: string,
  releaseMs: number,
  opts: { stats?: IoStats; fetchImpl?: typeof fetch; base?: string; now?: number } = {},
): Promise<{ odds: MarketOdds[]; errors: string[] }> {
  const odds: MarketOdds[] = [];
  const errors: string[] = [];
  for (const { series, kind } of seriesForEvent(eventKind)) {
    try {
      const events = await fetchSeriesEvents(series, opts);
      const e = pickEventForRelease(events, releaseMs);
      if (e) odds.push(summariseEvent(series, e, kind, opts.now));
    } catch (err) {
      errors.push(`${series}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { odds, errors };
}

function round4(x: number): number {
  return Math.round(x * 1e4) / 1e4;
}
