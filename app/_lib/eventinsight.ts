/**
 * Event analysis for the calendar, the event cards and the event page: what
 * the crowd prices and how that moved, what forecasters expect against the
 * last print, how far the same event moved the majors before, what it does
 * to each Phoenix market at a chosen leverage, how much real open interest
 * rides into it, and one plain sentence that says what the numbers mean.
 *
 * Everything here is pure and synchronous over inputs the pages already
 * fetch (calendar, Phoenix markets, crowd odds and their history, the venue
 * scan, the reactions study), so it costs no request of its own and is unit
 * tested. Nothing is invented: a missing input yields null and the screen
 * says so ("not enough history"), never a stand-in number.
 */
import type { CalendarRow, Impact } from "@/lib/calendar";
import type { CrowdMarket, CrowdOutcome, CrowdShape, CrowdSource } from "@/lib/crowd";
import type { PricePoint } from "@/lib/crowd/polymarket";
import type { MarketInfo } from "@/lib/phoenix";
import { reaction, REACTION_ASSETS, type ReactionKind } from "@/lib/reactions";
import type { BoardAggregate } from "@/lib/receipts/model";
import type { AssetClass } from "@/lib/types";
import { fmtLev, fmtPct, fmtProb } from "./format";
import { movedMarkets, riskThrough, typicalMove } from "./eventrisk";
import { etDayKey, weekDays } from "./week";

const DAY = 86_400_000;

/* ---------- Leverage ---------- */

/** The leverages a reader can price an event at; "max" is each market's own maximum. */
export const LEV_CHOICES = [5, 10, 20, "max"] as const;
export type Lev = (typeof LEV_CHOICES)[number];
export const DEFAULT_LEV: Lev = 20;

/** `?lev=` → a leverage choice; anything else is the default (20x). */
export function levOf(v: string | undefined | null): Lev {
  if (v === "max") return "max";
  const n = Number(v);
  return n === 5 || n === 10 || n === 20 ? n : DEFAULT_LEV;
}

export function levLabel(l: Lev): string {
  return l === "max" ? "max leverage" : `${l}x`;
}

export interface LadderOdds {
  leverage: number;
  long: number;
  short: number;
}

/** The ladder entry for a choice: the highest computed leverage at or under it (the market max for "max"). */
export function pickOdds(ladder: LadderOdds[], lev: Lev): (LadderOdds & { worst: number }) | null {
  if (!ladder.length) return null;
  const hit = lev === "max" ? ladder.at(-1)! : (ladder.filter((o) => o.leverage <= lev).at(-1) ?? ladder[0]!);
  return { ...hit, worst: Math.max(hit.long, hit.short) };
}

/* ---------- Perps it moves ---------- */

export interface PerpLine {
  symbol: string;
  name: string;
  logoUri?: string;
  color?: string;
  assetClass: AssetClass;
  /** 1σ release-minute move, fraction. */
  move: number;
  oiUsd: number;
  maxLeverage: number;
  /** Isolated liq odds through the release window at 5x / 10x / 20x / the market max. */
  ladder: LadderOdds[];
  /** Highest isolated leverage with liq odds at or under 1%, worst side. */
  safe: number | null;
}

interface MarketLike {
  symbol: string;
  name: string;
  logoUri?: string;
  color?: string;
  assetClass: AssetClass;
  oiUsd: number;
  maxLeverage: number;
}

/** The markets a row moves, ranked by the dollars a typical move shakes (open interest × the 1σ release move), top `n`. */
export function rankMoved(row: CalendarRow, markets: MarketLike[], n = 4): { top: { m: MarketLike; move: number }[]; moved: number; oiUsd: number } {
  const moved = movedMarkets(row, markets);
  const ranked: { m: MarketLike; move: number; w: number }[] = [];
  let oiUsd = 0;
  for (const m of moved) {
    oiUsd += m.oiUsd;
    const move = typicalMove(row, m.symbol, m.assetClass);
    if (move > 0) ranked.push({ m, move, w: (m.oiUsd + 1) * move });
  }
  ranked.sort((a, b) => b.w - a.w);
  return { top: ranked.slice(0, n), moved: moved.length, oiUsd };
}

/**
 * The markets a row moves (top `n`, see rankMoved), each with its liq-odds
 * ladder. `riskThrough` is memoised per (market, event kind), so repeat
 * views and same-kind rows are free.
 */
export function perpLines(row: CalendarRow, markets: MarketLike[], info: Map<string, MarketInfo>, n = 4): { lines: PerpLine[]; moved: number; oiUsd: number } {
  const { top, moved, oiUsd } = rankMoved(row, markets, n);
  const lines: PerpLine[] = top.map(({ m, move }) => {
    const mi = info.get(m.symbol);
    const risk = mi ? riskThrough(row, mi) : null;
    return {
      symbol: m.symbol,
      name: m.name,
      ...(m.logoUri ? { logoUri: m.logoUri } : {}),
      ...(m.color ? { color: m.color } : {}),
      assetClass: m.assetClass,
      move,
      oiUsd: m.oiUsd,
      maxLeverage: m.maxLeverage,
      ladder: risk ? risk.odds.map((o) => ({ leverage: o.leverage, long: o.long, short: o.short })) : [],
      safe: risk ? Math.min(risk.safeLeverage.long, risk.safeLeverage.short) : null,
    };
  });
  return { lines, moved, oiUsd };
}

/**
 * Compute every engine result `perpLines` will need, yielding to the event
 * loop every `sliceMs`, so a cold instance's first calendar view (a few
 * dozen ~3 ms engine calls) never blocks other requests for longer than a
 * slice. The page then builds synchronously from the warm memo.
 */
export async function warmPerps(rows: CalendarRow[], markets: MarketLike[], info: Map<string, MarketInfo>, n = 4, sliceMs = 8): Promise<void> {
  let t = performance.now();
  for (const row of rows) {
    for (const { m } of rankMoved(row, markets, n).top) {
      const mi = info.get(m.symbol);
      if (mi) riskThrough(row, mi);
      if (performance.now() - t > sliceMs) {
        await new Promise((resolve) => setImmediate(resolve));
        t = performance.now();
      }
    }
  }
}

/** The perp with the highest worst-side liq odds at `lev` (ties: more open interest). */
export function riskiest(lines: PerpLine[], lev: Lev): { line: PerpLine; odds: LadderOdds & { worst: number } } | null {
  let best: { line: PerpLine; odds: LadderOdds & { worst: number } } | null = null;
  for (const line of lines) {
    const odds = pickOdds(line.ladder, lev);
    if (!odds) continue;
    if (!best || odds.worst > best.odds.worst || (odds.worst === best.odds.worst && line.oiUsd > best.line.oiUsd)) best = { line, odds };
  }
  return best;
}

/* ---------- Forecasters: consensus against the prior print ---------- */

const SUFFIX: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

/** "0.3%", "150K", "-0.1%", "53.4", "4.25-4.50%" (first number) → value and unit; null when it is not a figure. */
export function parseFigure(s: string | undefined): { value: number; unit: string } | null {
  if (!s) return null;
  const m = /(-|−|\+)?\s*(\d+(?:\.\d+)?)\s*([KMBT%])?/i.exec(s.replace(/,/g, ""));
  if (!m) return null;
  const sign = m[1] === "-" || m[1] === "−" ? -1 : 1;
  const unit = (m[3] ?? "").toUpperCase();
  const value = sign * Number(m[2]) * (SUFFIX[unit] ?? 1);
  return Number.isFinite(value) ? { value, unit } : null;
}

export interface ConsensusRead {
  consensus: string | null;
  prior: string | null;
  /** Consensus against the prior print, when both are figures in the same unit. */
  dir: "up" | "down" | "flat" | null;
}

export function consensusRead(row: Pick<CalendarRow, "consensus" | "prior">): ConsensusRead | null {
  if (!row.consensus && !row.prior) return null;
  const c = parseFigure(row.consensus);
  const p = parseFigure(row.prior);
  let dir: ConsensusRead["dir"] = null;
  if (c && p && c.unit === p.unit) {
    const eps = Math.max(Math.abs(p.value), 1e-9) * 1e-6;
    dir = Math.abs(c.value - p.value) <= eps ? "flat" : c.value > p.value ? "up" : "down";
  }
  return { consensus: row.consensus ?? null, prior: row.prior ?? null, dir };
}

/* ---------- The crowd: odds, and how they moved ---------- */

export interface CrowdOutcomeRead {
  label: string;
  prob: number;
}

export interface CrowdRead {
  source: CrowdSource;
  url: string;
  question: string;
  shape: CrowdShape;
  headline: string;
  volumeUsd: number | null;
  stale: boolean;
  /** The outcome the headline, the 24 h change and the spark follow (see `leadOutcome`). */
  lead: CrowdOutcomeRead;
  /** Up to three live outcomes: most likely first, or in the market's own order for a binary question. */
  top: CrowdOutcomeRead[];
  /** The lead's change over the last 24 h, in probability (0.021 = 2.1 pts); null without a day of history. */
  change24h: number | null;
  /** The lead's price over the last week, oldest first, at most 48 points; null when the source keeps no history. */
  spark: number[] | null;
}

/** The leader's change over a day, from its own history (last point against the last one a day earlier). */
export function dayChange(points: PricePoint[]): number | null {
  if (points.length < 2) return null;
  const last = points.at(-1)!;
  const cut = last.t - DAY;
  let before: PricePoint | null = null;
  for (const p of points) {
    if (p.t <= cut) before = p;
    else break;
  }
  if (!before || last.t - before.t > 2 * DAY) return null;
  return Math.round((last.p - before.p) * 1e4) / 1e4;
}

/** At most `n` points, always keeping the last; prices rounded to 3 decimals (they ship in HTML). */
export function thin(points: PricePoint[], n = 48): number[] {
  if (!points.length) return [];
  const step = Math.max(1, Math.ceil(points.length / n));
  const out: number[] = [];
  for (let i = 0; i < points.length; i += step) out.push(Math.round(points[i]!.p * 1000) / 1000);
  const last = Math.round(points.at(-1)!.p * 1000) / 1000;
  if ((points.length - 1) % step !== 0) out.push(last);
  return out;
}

/**
 * The outcome a market is read by. For a binary question it is the question's
 * own side, the first live outcome in the market's order: "Yes", or the
 * earliest open deadline of a cumulative "by …" market (the side its headline
 * quotes). Otherwise it is the favourite.
 */
export function leadOutcome(m: CrowdMarket): CrowdOutcome | null {
  const live = m.outcomes.filter((o) => !o.settled);
  if (m.shape === "binary") return live[0] ?? null;
  return live.reduce<CrowdOutcome | null>((a, o) => (!a || o.prob > a.prob ? o : a), null);
}

/** The crowd's market as the screens read it; `history` is the lead's price history ([] when the source has none). */
export function crowdRead(m: CrowdMarket, history: PricePoint[]): CrowdRead | null {
  const lead = leadOutcome(m);
  if (!lead || !m.headline) return null;
  const live = m.outcomes.filter((o) => !o.settled);
  if (m.shape !== "binary") live.sort((a, b) => b.prob - a.prob);
  return {
    source: m.source,
    url: m.url,
    question: m.title,
    shape: m.shape,
    headline: m.headline,
    volumeUsd: m.volumeUsd,
    stale: !!m.stale,
    lead: { label: lead.label, prob: lead.prob },
    top: live.slice(0, 3).map((o) => ({ label: o.label, prob: o.prob })),
    change24h: dayChange(history),
    spark: history.length > 1 ? thin(history) : null,
  };
}

/** The token whose history the spark and the 24 h change follow (Polymarket only keeps history). */
export function leaderRef(m: CrowdMarket): string | null {
  const lead = leadOutcome(m);
  // Jupiter re-serves Polymarket books: its refs are the same CLOB tokens, so history reads alike.
  return (m.source === "polymarket" || m.source === "jupiter") && lead?.ref ? lead.ref : null;
}

/** Why a row shows no crowd odds, in words (never "none" when a market exists but did not load). */
export function noCrowdNote(row: Pick<CalendarRow, "crowdKey" | "at" | "endAt">, now: number, loadsWithin = Infinity): string {
  if (!row.crowdKey) return "No prediction market prices this one.";
  if ((row.endAt ?? row.at) + 3600_000 < now) return "Its prediction market has closed.";
  if (row.at - now >= loadsWithin) return "Crowd odds load two weeks out.";
  return "Crowd odds are unavailable right now.";
}

/* ---------- History: how the same event moved the majors before ---------- */

export interface HistoryAsset {
  asset: string;
  n: number;
  /** Largest move either way in the hour after a release: median, upper quartile and worst. */
  median: number;
  p75: number;
  max: number;
  /** Median of the same clock hour a week earlier, and event ÷ quiet. */
  quietMedian: number;
  ratio: number;
  /** The last eight releases, oldest first: hour swing, signed by where the hour closed. */
  last: { at: string; swing: number; up: boolean }[];
}

export interface HistoryRead {
  kind: ReactionKind;
  /** "Fed decisions", "CPI prints". */
  noun: string;
  assets: HistoryAsset[];
  source: string;
}

const NOUN: Record<ReactionKind, string> = { cpi: "CPI prints", jobs: "jobs reports", fomc: "Fed decisions", ppi: "PPI prints", pce: "PCE releases" };
const historyMemo = new Map<string, HistoryRead | null>();

/**
 * Past reactions of BTC, ETH and SOL to the same kind of release (the
 * reactions study, Binance spot 1-minute klines). Only for kinds the study
 * covers and rows that move crypto; anything else is null ("not enough history").
 */
export function historyRead(row: Pick<CalendarRow, "kind" | "moves">): HistoryRead | null {
  if (!row.moves.classes.includes("crypto")) return null;
  const key = row.kind;
  if (historyMemo.has(key)) return historyMemo.get(key)!;
  const assets: HistoryAsset[] = [];
  let kind: ReactionKind | null = null;
  for (const a of REACTION_ASSETS) {
    const r = reaction(row.kind, a);
    if (!r || r.n < 4) continue;
    kind = r.kind;
    assets.push({
      asset: a,
      n: r.n,
      median: r.median,
      p75: r.p75,
      max: r.max,
      quietMedian: r.quietMedian,
      ratio: r.ratio,
      last: r.prints.slice(-8).map((p) => ({ at: p.at, swing: p.excursion, up: p.close >= 0 })),
    });
  }
  const out = kind && assets.length ? { kind, noun: NOUN[kind], assets, source: "Binance spot, hour after each release" } : null;
  historyMemo.set(key, out);
  return out;
}

/* ---------- The venue: real Phoenix open interest riding into it ---------- */

export interface VenueRead {
  at: number;
  source: "venue" | "snapshot";
  oiUsd: number;
  positions: number;
  traders: number;
  atRiskUsd: number;
  threshold: number;
  expectedLiqUsd: number;
  expectedLiqUsdQuiet: number;
  /** Markets carrying the most modeled liquidations through it, real positions. */
  top: { symbol: string; expectedLiqUsd: number; atRiskUsd: number; oiUsd: number }[];
}

export function venueRead(b: { board: BoardAggregate; at: number; source: "venue" | "snapshot" } | null): VenueRead | null {
  if (!b || b.board.positions <= 0) return null;
  const x = b.board;
  return {
    at: b.at,
    source: b.source,
    oiUsd: x.oiUsd,
    positions: x.positions,
    traders: x.traders,
    atRiskUsd: x.atRiskUsd,
    threshold: x.threshold,
    expectedLiqUsd: x.expectedLiqUsd,
    expectedLiqUsdQuiet: x.expectedLiqUsdQuiet,
    top: [...x.bySymbol]
      .filter((s) => s.expectedLiqUsd > 0 || s.atRiskUsd > 0)
      .sort((a, b) => b.expectedLiqUsd - a.expectedLiqUsd)
      .slice(0, 3)
      .map((s) => ({ symbol: s.symbol, expectedLiqUsd: s.expectedLiqUsd, atRiskUsd: s.atRiskUsd, oiUsd: s.oiUsd })),
  };
}

/* ---------- What it means: one plain sentence from the numbers ---------- */

const pts = (d: number) => `${(Math.abs(d) * 100).toFixed(Math.abs(d) < 0.1 ? 1 : 0)} pts`;
const pct1 = (x: number) => fmtPct(x, x < 0.01 ? 2 : 1);

export interface MeaningInput {
  crowd: CrowdRead | null;
  cons: ConsensusRead | null;
  hist: HistoryRead | null;
  perps: PerpLine[];
  lev: Lev;
}

/**
 * Two short clauses, deterministic: what is expected (the crowd, else the
 * forecasters, else past releases), then what it does to leverage (the
 * riskiest market at the chosen leverage and the leverage that keeps it
 * under 1%). Never an LLM, never a number that is not on the screen.
 */
export function meaning({ crowd, cons, hist, perps, lev }: MeaningInput): string {
  const parts: string[] = [];
  const lead = crowd?.lead;
  if (crowd && lead) {
    const chg = crowd.change24h !== null && Math.abs(crowd.change24h) >= 0.03 ? `, ${crowd.change24h > 0 ? "up" : "down"} ${pts(crowd.change24h)} in a day` : "";
    const second = crowd.top[1];
    if (crowd.shape === "matchup") parts.push(`The crowd makes ${lead.label} the favourite at ${fmtProb(lead.prob)}${chg}.`);
    else if (crowd.shape === "binary") {
      // "Yes" reads as the question itself; a deadline ("By December 12") qualifies it; anything else is named.
      const side = /^yes$/i.test(lead.label) ? "" : /^by\s/i.test(lead.label) ? ` by ${lead.label.slice(3)}` : ` (${lead.label})`;
      parts.push(`The crowd puts "${crowd.question}"${side} at ${fmtProb(lead.prob)}${chg}.`);
    } else if (crowd.shape === "buckets")
      parts.push(`The crowd's most likely print is ${lead.label} (${fmtProb(lead.prob)})${second ? `, then ${second.label} (${fmtProb(second.prob)})` : ""}${chg}.`);
    else if (lead.prob >= 0.9) parts.push(`The crowd is all but sure: ${lead.label} at ${fmtProb(lead.prob)}, so only a surprise moves price.`);
    else if (lead.prob >= 0.6 || !second) parts.push(`The crowd leans to ${lead.label} at ${fmtProb(lead.prob)}${chg}.`);
    else parts.push(`The crowd is split: ${lead.label} ${fmtProb(lead.prob)}, ${second.label} ${fmtProb(second.prob)}${chg}.`);
  } else if (cons?.consensus) {
    const vs = cons.prior
      ? cons.dir === "flat"
        ? `, the same as last time`
        : cons.dir
          ? `, ${cons.dir === "up" ? "up" : "down"} from ${cons.prior}`
          : ` against ${cons.prior} last time`
      : "";
    parts.push(`Forecasters expect ${cons.consensus}${vs}.`);
  } else if (hist) {
    const a = hist.assets.find((x) => x.asset === "BTC") ?? hist.assets[0]!;
    parts.push(`${a.asset} has swung a median ${pct1(a.median)} in the hour after the last ${a.n} ${hist.noun} (worst ${pct1(a.max)}).`);
  }

  const worst = riskiest(perps, lev);
  if (worst && worst.odds.worst >= 0.01) {
    const at =
      lev !== "max" && worst.odds.leverage < lev
        ? ` at its ${fmtLev(worst.odds.leverage)} max`
        : lev === "max"
          ? ` at its ${fmtLev(worst.odds.leverage)} max`
          : ` at ${fmtLev(worst.odds.leverage)}`;
    const safe = worst.line.safe !== null && worst.line.safe >= 1 && worst.line.safe < worst.odds.leverage ? `; staying under 1% means ${fmtLev(worst.line.safe)} or less` : "";
    parts.push(`${worst.line.symbol}${at} carries ${fmtProb(worst.odds.worst)} liq odds through it${safe}.`);
  } else if (worst) {
    const big = [...perps].sort((a, b) => b.move - a.move)[0]!;
    parts.push(`At ${levLabel(lev)}, none of the markets it moves most tops 1% liq odds; the biggest typical swing is ${big.symbol} ±${pct1(big.move)}.`);
  } else if (perps.length) {
    const big = [...perps].sort((a, b) => b.move - a.move)[0]!;
    parts.push(`Its biggest typical swing on Phoenix is ${big.symbol} ±${pct1(big.move)}.`);
  } else {
    parts.push("No Phoenix market is priced off it.");
  }
  return parts.join(" ");
}

/* ---------- The fortnight at a glance: impact heat by New York day ---------- */

/** "2026-12-09": the New York calendar day of an instant (anchors and grouping share it). */
export const dayKey = etDayKey;

export interface DayCell {
  key: string;
  dow: string;
  date: string;
  month: string;
  today: boolean;
  count: number;
  high: number;
  /** 0–1: how loaded the day is (high 3, medium 1, low 0.3; 7 points is full). */
  heat: number;
  /** The heat in four steps for the strip's fill and legend: 0 quiet, 1 light, 2 busy, 3 heavy. */
  level: 0 | 1 | 2 | 3;
  /** The day's biggest events, at most two, highest impact first, then earliest. */
  top: { id: string; short: string; impact: Impact; at: number; timeKnown: boolean }[];
}

const W: Record<Impact, number> = { high: 3, medium: 1, low: 0.3 };
const RANK: Record<Impact, number> = { high: 0, medium: 1, low: 2 };

/** Heat to its step: light below one high-impact print's worth, heavy from two. */
export function heatLevel(heat: number, count: number): DayCell["level"] {
  if (!count) return 0;
  return heat < 0.3 ? 1 : heat < 0.7 ? 2 : 3;
}

/** `days` New York days from today, each with its load (the landing's week, bucketed by app/_lib/week). */
export function weekStrip(rows: readonly CalendarRow[], now: number, days = 14): DayCell[] {
  return weekDays(rows, now, days).map((d) => {
    let score = 0;
    let high = 0;
    for (const r of d.rows) {
      score += W[r.impact];
      if (r.impact === "high") high++;
    }
    const heat = Math.min(1, Math.round((score / 7) * 100) / 100);
    return {
      key: d.key,
      dow: d.dow,
      date: String(d.day),
      month: d.mon,
      today: d.today,
      count: d.rows.length,
      high,
      heat,
      level: heatLevel(heat, d.rows.length),
      // The day's rows come in time order, so a stable sort by impact keeps the earliest first within each impact.
      top: [...d.rows]
        .sort((a, b) => RANK[a.impact] - RANK[b.impact])
        .slice(0, 2)
        .map((r) => ({ id: r.id, short: r.short, impact: r.impact, at: r.at, timeKnown: r.timeKnown })),
    };
  });
}
