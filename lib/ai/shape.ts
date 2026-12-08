/**
 * Brace data as the model reads it: compact, rounded, every figure with its
 * unit in the key name, every third-party string cleaned and capped. These
 * are pure functions over structural types, so tests feed fixtures and the
 * app feeds its live rows.
 *
 * Probabilities and moves stay fractions (0.094 = 9.4%), named `*Pct` only
 * after conversion. Times are ISO plus a readable ET string.
 */
import type { CalendarRow } from "@/lib/calendar/types";
import type { CrowdMarket } from "@/lib/crowd/types";
import type { AssetClass } from "@/lib/types";
import type { EventCard, MarketCard } from "./types";
import { clean } from "./validate";

/** A market row with the fields the assistant uses (app/_lib/catalog's MarketRow satisfies it). */
export interface MarketLike {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  mark: number | null;
  change24h: number | null;
  oiUsd: number;
  volume24hUsd: number;
  fundingApr: number | null;
  maxLeverage: number;
  maintenanceRate: number;
  nextEvent: { id: string; title: string; releaseAt: number } | null;
  eventRisk: {
    jumpSd: number;
    odds: { leverage: number; long: number; short: number }[];
    safeLeverage: { long: number; short: number };
  } | null;
}

/** Third-party text: cleaned, one line, capped. */
export function text(s: string | undefined, max = 280): string | undefined {
  if (!s) return undefined;
  const t = clean(s).replace(/\s+/g, " ");
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const round = (x: number, dp: number) => (Number.isFinite(x) ? Math.round(x * 10 ** dp) / 10 ** dp : x);
/** A fraction as a percentage number with sensible precision (0.0943 → 9.43, 0.00007 → 0.007). */
export function pct(f: number): number {
  const p = f * 100;
  const a = Math.abs(p);
  return round(p, a >= 10 ? 1 : a >= 1 ? 2 : a >= 0.01 ? 3 : 5);
}
const usd = (x: number) => Math.round(x);

/** A price as the panel shows it: "47,541", "66.81", "0.0123". */
export function priceLabel(v: number): string {
  return v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(2) : v.toPrecision(3);
}

/** A fraction as people read it: "9.9%", "0.04%", "<0.01%" (step summaries; the panel formats cards the same way). */
export function pctLabel(f: number): string {
  if (!Number.isFinite(f) || f < 0.0001) return "<0.01%";
  return f < 0.01 ? `${(f * 100).toFixed(2)}%` : f < 0.1 ? `${(f * 100).toFixed(1)}%` : `${Math.round(f * 100)}%`;
}

const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const ET_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" });

export function whenEt(at: number, timeKnown = true): string {
  return timeKnown ? `${ET.format(at)} ET` : `${ET_DAY.format(at)} (time not announced)`;
}

/** "in 2d 4h", "in 35m", "released 3h ago", "live now". */
export function relative(at: number, now: number, endAt?: number): string {
  const end = (endAt ?? at) + 3600_000;
  if (now >= at - 30 * 60_000 && now < end) return "live now (inside the release window)";
  const ms = Math.abs(at - now);
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60_000);
  const span = d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  return at > now ? `in ${span}` : `released ${span} ago`;
}

export function eventPath(row: Pick<CalendarRow, "id" | "eventId">): string {
  return `/e/${encodeURIComponent(row.eventId ?? row.id)}`;
}
export function marketPath(symbol: string): string {
  return `/markets/${encodeURIComponent(symbol)}`;
}

/** One calendar row for the model. */
export function rowFacts(row: CalendarRow, now: number) {
  return {
    id: row.eventId ?? row.id,
    title: text(row.title, 120),
    page: eventPath(row),
    at: new Date(row.at).toISOString(),
    whenEt: whenEt(row.at, row.timeKnown),
    status: relative(row.at, now, row.endAt),
    impact: row.impact,
    category: row.category,
    ...(row.consensus ? { consensus: text(row.consensus, 60) } : {}),
    ...(row.prior ? { prior: text(row.prior, 60) } : {}),
    ...(row.note ? { note: text(row.note, 240) } : {}),
    moves: { assetClasses: row.moves.classes, symbols: row.moves.symbols.slice(0, 8) },
    ...(row.crowdKey ? { crowdKey: row.crowdKey } : {}),
    source: { name: text(row.source.name, 60), url: row.source.url },
    dateCheckedBy: row.verified,
  };
}

/** The crowd's market for the model: top outcomes with their probabilities. */
export function crowdFacts(c: CrowdMarket, top = 6) {
  const outs = c.outcomes
    .filter((o) => !o.settled)
    .sort((a, b) => b.prob - a.prob)
    .slice(0, top);
  return {
    question: text(c.title, 140),
    source: c.source,
    url: c.url,
    headline: text(c.headline, 80),
    outcomes: outs.map((o) => ({ label: text(o.label, 60), probabilityPct: pct(o.prob) })),
    ...(c.volumeUsd !== null ? { volumeUsd: usd(c.volumeUsd) } : {}),
    ...(c.closesAt ? { closes: new Date(c.closesAt).toISOString() } : {}),
    readAt: new Date(c.asOf).toISOString(),
    ...(c.stale ? { stale: "the source is failing; this is the last good read" } : {}),
  };
}

/** Worst-side odds at each computed leverage, as percentages. */
export function oddsLadder(odds: { leverage: number; long: number; short: number }[]) {
  return odds.map((o) => ({ leverage: o.leverage, longPct: pct(o.long), shortPct: pct(o.short) }));
}

/** Odds at `leverage`, or the market max when lower, worst side. */
export function oddsAt(m: Pick<MarketLike, "eventRisk" | "maxLeverage">, leverage: number): number | null {
  if (!m.eventRisk) return null;
  const lev = Math.min(leverage, m.maxLeverage);
  const pick = m.eventRisk.odds.filter((o) => o.leverage <= lev).at(-1) ?? m.eventRisk.odds[0];
  return pick ? Math.max(pick.long, pick.short) : null;
}

/** Odds at 20x, or the market max when lower, worst side. */
export function odds20(m: Pick<MarketLike, "eventRisk" | "maxLeverage">): number | null {
  return oddsAt(m, 20);
}

/** One market for the model. */
export function marketFacts(m: MarketLike, detail = false) {
  return {
    symbol: m.symbol,
    name: text(m.name, 60),
    page: marketPath(m.symbol),
    assetClass: m.assetClass,
    mark: m.mark,
    ...(m.change24h !== null ? { change24hPct: pct(m.change24h) } : {}),
    openInterestUsd: usd(m.oiUsd),
    volume24hUsd: usd(m.volume24hUsd),
    ...(m.fundingApr !== null ? { fundingAprPct: pct(m.fundingApr) } : {}),
    maxLeverage: m.maxLeverage,
    ...(detail ? { maintenanceMarginRatePct: pct(m.maintenanceRate) } : {}),
    ...(m.nextEvent
      ? {
          nextEvent: { id: m.nextEvent.id, title: text(m.nextEvent.title, 100), page: `/e/${encodeURIComponent(m.nextEvent.id)}`, at: new Date(m.nextEvent.releaseAt).toISOString() },
        }
      : {}),
    ...(m.eventRisk
      ? detail
        ? {
            liqOddsThroughNextEvent: {
              note: "isolated position, modeled probability price touches the liquidation level in the 90-minute release window",
              releaseJump1SigmaPct: pct(m.eventRisk.jumpSd),
              byLeverage: oddsLadder(m.eventRisk.odds),
              safeLeverageUnder1Pct: m.eventRisk.safeLeverage,
            },
          }
        : m.maxLeverage < 20
          ? // A market capped under 20x: the odds are at its max, and the key says so.
            { liqOddsAtMaxLeverageWorstSidePct: pct(odds20(m) ?? 0) }
          : { liqOdds20xWorstSidePct: pct(odds20(m) ?? 0) }
      : {}),
  };
}

export function eventCard(row: CalendarRow, crowd: string | undefined, lead: EventCard["lead"] | undefined): EventCard {
  return {
    kind: "event",
    id: row.eventId ?? row.id,
    href: eventPath(row),
    title: text(row.title, 90) ?? row.short,
    at: new Date(row.at).toISOString(),
    timeKnown: row.timeKnown,
    impact: row.impact,
    category: row.category,
    ...(crowd ? { crowd: text(crowd, 60) } : {}),
    ...(lead ? { lead } : {}),
  };
}

export function marketCard(m: MarketLike): MarketCard {
  return {
    kind: "market",
    symbol: m.symbol,
    href: marketPath(m.symbol),
    name: text(m.name, 40) ?? m.symbol,
    mark: m.mark,
    change24h: m.change24h,
    odds10: oddsAt(m, 10),
    odds20: odds20(m),
    maxLeverage: m.maxLeverage,
    ...(m.nextEvent ? { nextEvent: { id: m.nextEvent.id, title: text(m.nextEvent.title, 60) ?? "", at: new Date(m.nextEvent.releaseAt).toISOString() } } : {}),
  };
}
