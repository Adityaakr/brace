/**
 * What the Neutralize ticket shows, derived from the engine's priced tickets
 * (lib/trade/plays.ts): which play to lead with and why, the before and after
 * figures, the liquidation-distance meter, the timeline and the one-line
 * summary on the action bar. Pure and cheap (no Intl construction, no engine
 * calls), so it reruns on every slider tick with the ticket itself.
 */
import { stressMove } from "@/lib/trade/plays";
import type { TicketSeed } from "@/lib/trade/seed";
import { updownAsset, worldEventFor } from "@/lib/world/events";
import type { PlayKind, Ticket, Trigger } from "@/lib/trade/types";
import { band, fmtEt, fmtLev, fmtPct, fmtPrice, fmtProb, fmtUsd } from "../../_lib/format";
import type { Band } from "../../_lib/model";

export interface PlayInfo {
  id: PlayKind;
  name: string;
  /** One plain sentence: what the play does. */
  what: string;
}

export const PLAYS: PlayInfo[] = [
  { id: "timeout", name: "Timeout", what: "Cut leverage before the print, buy the size back after." },
  { id: "shield", name: "Shield", what: "Move idle cross margin into this position for the window." },
  { id: "hedge", name: "Hedge", what: "Keep full size. Buy the outcome that pays if it goes against you." },
  { id: "floor", name: "Floor", what: "Keep full size. Buy contracts that pay out near your liq price." },
];

export type Availability = "live" | "devnet" | "quote" | "blocked" | "demo";

export interface PlayStatus {
  tone: Availability;
  /** Short chip text. */
  label: string;
  /** The honest sentence behind the chip. */
  note: string;
}

/**
 * Where each play stands today. Timeout's sign-once program is tested on
 * devnet and a mainnet fork only; on mainnet the trader signs each leg as a
 * plain Phoenix order, and the chip says so rather than implying the program runs.
 */
export function playStatus(play: PlayKind, seed: Pick<TicketSeed, "demo" | "position" | "crossFreeCollateral"> & { event: Pick<TicketSeed["event"], "id"> }): PlayStatus {
  if (seed.demo) return { tone: "demo", label: "Demo", note: "Demo book: it prices live, there is nothing to sign." };
  switch (play) {
    case "timeout":
      return {
        tone: "live",
        label: "Available",
        note: "Timeout cuts your leverage now. When the window closes, we'll send you a one-tap restore. Both are Phoenix orders you sign; the sign-once Timeout program is on devnet only, not on mainnet yet.",
      };
    case "shield": {
      const isolated = seed.position.marginMode === "isolated" && seed.position.subaccountIndex > 0;
      if (!isolated) return { tone: "blocked", label: "Isolated only", note: "Shield tops up isolated positions; this one already shares the cross account." };
      if (seed.crossFreeCollateral <= 0) return { tone: "blocked", label: "No free margin", note: "No free USDC in your cross account to move in." };
      return { tone: "live", label: "Available", note: "Two Phoenix margin transfers, each signed in your wallet." };
    }
    case "hedge":
      return worldEventFor(seed.event.id)
        ? { tone: "quote", label: "Live quote", note: "Priced from World's market on the decision, re-quoted every 5 s; you sign in your own wallet where World allows it." }
        : { tone: "quote", label: "Live quote", note: "Priced from World when it lists a market on this event; buying depends on your region." };
    case "floor":
      return updownAsset(seed.position.symbol)
        ? { tone: "quote", label: "Live quote", note: `Priced from World's hourly ${updownAsset(seed.position.symbol)} Up/Down round over the release; you sign in your own wallet where World allows it.` }
        : { tone: "quote", label: "Live quote", note: "Priced from World when it runs an Up/Down round on this asset; buying depends on your region." };
  }
}

export interface Recommendation {
  play: PlayKind;
  /** One line: why this play first. */
  why: string;
}

/**
 * Lead with Shield when it can run and gets the odds as low as Timeout would
 * (or under 2%): it keeps the full size and pays no trading fee. Otherwise
 * Timeout when there is anything to cut, else Hedge, which keeps full size.
 */
export function recommend(timeout: Ticket, shield: Ticket, eventShort: string): Recommendation {
  if (shield.executable && shield.after.withEvent <= Math.max(0.02, timeout.after.withEvent)) {
    return { play: "shield", why: `Keeps your full size with no trading fee and ${effect(shield, eventShort)}.` };
  }
  if (timeout.executable) {
    return { play: "timeout", why: `${capital(effect(timeout, eventShort))} for ${fmtUsd(timeout.cost.total, { cents: true })}, then restores your size.` };
  }
  return { play: "hedge", why: `Your leverage is already low; a hedge keeps full size and pays if ${eventShort} goes against you.` };
}

/**
 * What the play changes, in the terms that move: the odds when they visibly
 * change, else the worst case and the distance to liquidation (at "<0.01%"
 * both sides of an odds change print the same).
 */
function effect(t: Ticket, eventShort: string): string {
  const b = fmtProb(t.before.withEvent);
  const a = fmtProb(t.after.withEvent);
  if (a !== b) return `takes liq odds through ${eventShort} from ${b} to ${a}`;
  const away = t.after.distance >= 1 ? "out of reach" : `${fmtPct(t.after.distance, 1)} away`;
  return `cuts the worst case from ${fmtUsd(t.worstCaseWithout, { cents: true })} to ${fmtUsd(t.worstCase, { cents: true })} and moves liq to ${away}`;
}

const capital = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

export interface Verdict {
  band: Band;
  /** Headline for the risk card. */
  title: string;
  /** Plain-language reading of the odds. */
  body: string;
}

/** Read the current liq odds through the window as a decision, not a number alone. */
export function verdict(t: Ticket, eventShort: string): Verdict {
  const p = t.before.withEvent;
  const b = band(p);
  const quiet = t.before.quiet;
  const mult = quiet > 0 && p >= 0.0001 ? p / quiet : 0;
  const vsQuiet = mult >= 1.5 ? ` That is ${mult >= 10 ? Math.round(mult) : mult.toFixed(1)}× a quiet day.` : "";
  switch (b) {
    case "calm":
      return { band: b, title: "Low risk through this print", body: `Liq odds through ${eventShort} are ${fmtProb(p)}. Holding is reasonable; neutralize only to shrink the worst case.${vsQuiet}` };
    case "watch":
      return { band: b, title: "Worth a look before the print", body: `Liq odds through ${eventShort} are ${fmtProb(p)}.${vsQuiet}` };
    case "danger":
      return { band: b, title: "High risk through this print", body: `Liq odds through ${eventShort} are ${fmtProb(p)}.${vsQuiet} Cutting before the print is the cheap fix.` };
    case "critical":
      return { band: b, title: "Severe risk through this print", body: `Liq odds through ${eventShort} are ${fmtProb(p)}.${vsQuiet} A typical move can liquidate this position.` };
  }
}

export interface CompareRow {
  key: "odds" | "liq" | "worst" | "size" | "cost";
  label: string;
  before: string;
  after: string;
  /** Sub-line under each value (e.g. distance to liq). */
  beforeSub?: string;
  afterSub?: string;
  /** true = after is better, false = worse, null = unchanged or not comparable. */
  better: boolean | null;
  beforeBand?: Band;
  afterBand?: Band;
}

function liqText(price: number): string {
  return Number.isFinite(price) && price > 0 ? fmtPrice(price) : "none";
}

function awayText(side: "long" | "short", distance: number): string {
  if (side === "long" && distance >= 1) return "out of reach";
  return `${fmtPct(Math.min(distance, 9.99), distance >= 1 ? 0 : 1)} away`;
}

/** Size held through the print, as a fraction of today's. */
export function keptFraction(t: Ticket, currentLeverage: number, targetLeverage: number): number {
  if (t.play !== "timeout" || !t.executable) return 1;
  return currentLeverage > 0 ? Math.min(1, targetLeverage / currentLeverage) : 1;
}

/** The before → after table, every value straight from the engine's ticket. */
export function compareRows(t: Ticket, side: "long" | "short", kept: number): CompareRow[] {
  const oddsBetter = t.after.withEvent < t.before.withEvent ? true : t.after.withEvent > t.before.withEvent ? false : null;
  const liqBetter = t.after.distance > t.before.distance + 1e-9 ? true : t.after.distance < t.before.distance - 1e-9 ? false : null;
  const worstBetter = t.worstCase < t.worstCaseWithout - 0.005 ? true : t.worstCase > t.worstCaseWithout + 0.005 ? false : null;
  return [
    {
      key: "odds",
      label: "Liq odds through the window",
      before: fmtProb(t.before.withEvent),
      after: fmtProb(t.after.withEvent),
      better: oddsBetter,
      beforeBand: band(t.before.withEvent),
      afterBand: band(t.after.withEvent),
    },
    {
      key: "liq",
      label: "Liquidation price",
      before: liqText(t.before.liquidationPrice),
      after: liqText(t.after.liquidationPrice),
      beforeSub: awayText(side, t.before.distance),
      afterSub: awayText(side, t.after.distance),
      better: liqBetter,
    },
    {
      key: "worst",
      label: "Worst case (3σ move)",
      before: fmtUsd(t.worstCaseWithout, { cents: true }),
      after: fmtUsd(t.worstCase, { cents: true }),
      better: worstBetter,
    },
    {
      key: "size",
      label: "Size through the print",
      before: "100%",
      after: `${Math.round(kept * 100)}%`,
      better: null,
    },
    {
      key: "cost",
      label: "Cost, all in",
      before: "—",
      after: fmtUsd(t.cost.total, { cents: true }),
      afterSub: t.cost.premium > 0 ? "premium + fees" : t.cost.exchangeFees > 0 ? "fees + impact" : "network only",
      better: null,
    },
  ];
}

export interface DistanceMeter {
  /** Track scale: the fraction of price the full track represents. */
  scale: number;
  /** 3σ move through the window, fraction of price. */
  stress: number;
  before: number;
  after: number;
  /** Positions on the track, 0..1. */
  stressAt: number;
  beforeAt: number;
  afterAt: number;
  /** True when the 3σ move reaches the liquidation price. */
  beforeInside: boolean;
  afterInside: boolean;
}

/**
 * How far liquidation sits against a 3σ move through the window, before and
 * after the play. The track spans whichever is larger, plus headroom, capped so
 * an out-of-reach liq does not squash the stress band to nothing.
 */
export function distanceMeter(t: Ticket, model: TicketSeed["model"]): DistanceMeter {
  const stress = stressMove(model);
  const cap = Math.max(stress * 4, 0.05);
  const b = Math.min(t.before.distance, cap);
  const a = Math.min(t.after.distance, cap);
  const scale = Math.max(stress, b, a) * 1.15 || 1;
  const at = (x: number) => Math.min(1, Math.max(0, x / scale));
  return {
    scale,
    stress,
    before: t.before.distance,
    after: t.after.distance,
    stressAt: at(stress),
    beforeAt: at(b),
    afterAt: at(a),
    beforeInside: stress >= t.before.distance,
    afterInside: stress >= t.after.distance,
  };
}

export interface TimelineStep {
  key: "act" | "print" | "restore";
  label: string;
  /** Clock text, e.g. "1:55 PM ET"; "Now" or "You decide". */
  time: string;
  /** Day text when not the print's day, e.g. "Tue, Dec 9". */
  day?: string;
}

export interface Timeline {
  steps: TimelineStep[];
  /** The span the play covers, for the shaded band ("Protected 1:55–3:00 PM ET"). */
  covered: string;
}

const iso = (ms: number) => new Date(ms).toISOString();

function when(t: Trigger | null): string {
  if (!t || t.kind === "now") return "Now";
  if (t.kind === "clock" || t.kind === "outcome") return fmtEt(iso(t.at));
  return "On a signal";
}

/** Cut (or move in, or buy) → print → restore, as the play's own legs say. */
export function timeline(args: {
  play: PlayKind;
  release: number;
  windowEnd: number;
  first: Trigger | null;
  restore: Trigger | null;
  manualRestore: boolean;
}): Timeline {
  const { play, release, windowEnd, first, restore, manualRestore } = args;
  const print = { key: "print" as const, label: "Print", time: fmtEt(iso(release)) };
  if (play === "hedge" || play === "floor") {
    return {
      steps: [{ key: "act", label: "Buy cover", time: "Now" }, print, { key: "restore", label: play === "hedge" ? "Settles" : "Pays at expiry", time: "After the window" }],
      covered: `Covered through ${fmtEt(iso(windowEnd))}`,
    };
  }
  const actLabel = play === "timeout" ? "Cut" : "Move margin in";
  const backLabel = play === "timeout" ? "Restore" : "Move it back";
  const back = manualRestore ? "You decide" : when(restore);
  const start = when(first);
  return {
    steps: [{ key: "act", label: actLabel, time: start }, print, { key: "restore", label: backLabel, time: back }],
    covered: manualRestore ? `Protected from ${start === "Now" ? "now" : start} until you restore` : `Protected ${start === "Now" ? "from now" : start} → ${back}`,
  };
}

export interface ActionSummary {
  /** The exact sentence of what happens and when. */
  text: string;
  /** The primary button. */
  button: string;
}

/** The action bar: one sentence of what will happen and when, and the button that does it. */
export function actionSummary(args: {
  play: PlayKind;
  symbol: string;
  ticket: Ticket;
  target: number;
  first: Trigger | null;
  restore: Trigger | null;
  manualRestore: boolean;
  shieldAmount: number;
}): ActionSummary {
  const { play, symbol, ticket: t, target, first, restore, manualRestore } = args;
  const cost = fmtUsd(t.cost.total, { cents: true });
  const at = when(first);
  const back = manualRestore ? "you restore it yourself" : `back at ${when(restore)}`;
  switch (play) {
    case "timeout": {
      const cutAt = at === "Now" ? "now" : `at ${at}`;
      return {
        text: `Cut ${symbol} to ${fmtLev(target)} ${cutAt}; ${manualRestore ? "you restore it yourself" : `restore at ${when(restore)}`}. About ${cost} all in.`,
        button: at === "Now" ? "Review the cut" : "Arm Timeout",
      };
    }
    case "shield":
      return {
        text: `Move ${fmtUsd(args.shieldAmount, { cents: true })} into ${symbol} ${at === "Now" ? "now" : `at ${at}`}, ${back}. Network fee only (${cost}).`,
        button: at === "Now" ? "Review the margin move" : "Arm Shield",
      };
    case "hedge":
    case "floor":
      return {
        text: t.legs[0] ? `${t.legs[0].label}. ${cost} all in.` : t.blockedReason ?? "No live quote for this event yet.",
        button: `Buy ${play === "hedge" ? "the hedge" : "the floor"}`,
      };
  }
}
