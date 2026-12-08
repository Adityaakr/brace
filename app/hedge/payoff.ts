/**
 * Scenario payoffs for the Hedge and Neutralize section: what a position makes
 * or loses through one release window, held as it is and with a play, across a
 * range of price moves. Pure and cheap (a few hundred multiplications), so it
 * reruns with the ticket on every control change.
 *
 * Every input comes from a ticket priced by lib/trade/plays.ts. Nothing here
 * prices a play or computes liq odds: the loss at liquidation is the
 * collateral, as `lossAt` in plays.ts takes it, and a play's own cost is its
 * ticket's `cost.total`.
 */
import { stressMove } from "@/lib/trade/plays";
import type { CoverQuote } from "@/lib/trade/plays";
import type { WindowModel } from "@/lib/trade/odds";
import type { PlayKind, Ticket } from "@/lib/trade/types";

type Side = "long" | "short";

/** A perp as it stands through the window. */
export interface PerpLeg {
  side: Side;
  notional: number;
  collateral: number;
  /** Adverse move to liquidation, as a fraction of price. */
  distance: number;
}

/**
 * P&L of a perp for a price move through the window (signed: +0.02 is price up
 * 2%). A move that reaches the liquidation distance against the position takes
 * the whole collateral, as plays.ts's `lossAt` does; anything short of it
 * marks the notional to the move.
 */
export function perpPnl(leg: PerpLeg, move: number): number {
  if (!(leg.notional > 0)) return 0;
  const against = leg.side === "long" ? -move : move;
  if (against >= leg.distance) return -leg.collateral;
  return (leg.side === "long" ? 1 : -1) * leg.notional * move;
}

/** The position through the window as the ticket leaves it: smaller for Timeout, better margined for Shield, unchanged for a cover. */
export function legAfter(t: Ticket, side: Side, notional: number, collateral: number, kept: number): PerpLeg {
  switch (t.play) {
    case "timeout": {
      const n = t.executable ? notional * kept : notional;
      // The ticket's geometry after the cut: collateral = notional / leverage (fees on the cut already out).
      const c = n > 0 && Number.isFinite(t.after.leverage) && t.after.leverage > 0 ? n / t.after.leverage : collateral;
      return { side, notional: n, collateral: c, distance: t.after.distance };
    }
    case "shield": {
      const c = Number.isFinite(t.after.leverage) && t.after.leverage > 0 ? notional / t.after.leverage : collateral;
      return { side, notional, collateral: c, distance: t.after.distance };
    }
    case "hedge":
    case "floor":
      return { side, notional, collateral, distance: t.before.distance };
  }
}

/** When a cover pays: Hedge on the decision (whatever the price does), Floor when the hour closes against the position. */
export function coverPays(play: PlayKind, side: Side, move: number): boolean | null {
  if (play === "floor") return side === "long" ? move < 0 : move >= 0;
  return null;
}

export interface PayoffArgs {
  ticket: Ticket;
  side: Side;
  /** The position's notional and collateral today. */
  notional: number;
  collateral: number;
  /** Share of size held through the window (Timeout); 1 otherwise. */
  kept: number;
  /** The live cover quote behind a Hedge or Floor ticket, null when there is none. */
  quote: CoverQuote | null;
}

export interface Payoff {
  /** P&L held as it is. */
  hold: (move: number) => number;
  /** P&L with the play. For Hedge, `hit` is the case where the bracket lands. */
  with: (move: number, hit?: boolean) => number;
  /** True when the play's P&L depends on an outcome the price move does not settle (Hedge's decision bracket). */
  outcomeDriven: boolean;
  /** False when there is nothing to compare: Hedge or Floor without a quote, or a Timeout or Shield that cannot run. */
  priced: boolean;
  /**
   * With the play at no move, as the "No move" row reads it: roughly flat. World's Up/Down round pays
   * Up on an exact tie, which would show a short's floor paying out at no move, so a floor counts no
   * payout here on either side: the premium is spent.
   */
  flat: number;
}

export function payoff(a: PayoffArgs): Payoff {
  const { ticket: t, side } = a;
  const before: PerpLeg = { side, notional: a.notional, collateral: a.collateral, distance: t.before.distance };
  const after = legAfter(t, side, a.notional, a.collateral, a.kept);
  const cost = t.cost.total;
  const cover = t.play === "hedge" || t.play === "floor";
  const payout = cover && a.quote ? a.quote.payout : 0;
  const priced = cover ? a.quote !== null : t.executable;
  const withPlay = (m: number, hit?: boolean) => {
    if (!priced) return perpPnl(before, m);
    const base = perpPnl(after, m) - cost;
    if (t.play === "hedge") return base + (hit ? payout : 0);
    if (t.play === "floor") return base + (coverPays("floor", side, m) ? payout : 0);
    return base;
  };
  return {
    hold: (m) => perpPnl(before, m),
    with: withPlay,
    outcomeDriven: t.play === "hedge",
    priced,
    flat: t.play === "floor" && priced ? perpPnl(after, 0) - cost : withPlay(0, false),
  };
}

export interface ScenarioRow {
  key: "big-against" | "against" | "flat" | "for" | "big-for";
  label: string;
  /** Signed price move, fraction. */
  move: number;
  hold: number;
  /** With the play (for Hedge: the bracket misses). */
  with: number;
  /** Hedge only: the bracket lands. */
  withHit: number | null;
}

/** One standard deviation of the window move (diffusion plus the release's jump), the stress move over three. */
export function windowSigma(model: WindowModel): number {
  return stressMove(model) / 3;
}

/** Five scenarios a trader reads at a glance: a 3σ and a 1σ move each way, and no move. */
export function scenarioRows(p: Payoff, side: Side, model: WindowModel): ScenarioRow[] {
  const sd = windowSigma(model);
  const sign = side === "long" ? 1 : -1;
  const rows: [ScenarioRow["key"], string, number][] = [
    ["big-against", "Big move against you (3σ)", -3 * sd * sign],
    ["against", "Typical move against you (1σ)", -sd * sign],
    ["flat", "No move", 0],
    ["for", "Typical move your way (1σ)", sd * sign],
    ["big-for", "Big move your way (3σ)", 3 * sd * sign],
  ];
  return rows.map(([key, label, move]) => ({
    key,
    label,
    move,
    hold: p.hold(move),
    with: key === "flat" ? p.flat : p.with(move, false),
    withHit: p.outcomeDriven && p.priced ? p.with(move, true) : null,
  }));
}

export interface Curve {
  key: "hold" | "with" | "hit";
  points: [move: number, pnl: number][];
}

/**
 * The chart's curves over ±`span` (default 4σ), sampled densely enough that the
 * liquidation cliff and Floor's step read as vertical edges. The liquidation
 * moves are added as exact points on both sides so the cliff never smears.
 */
export function curves(p: Payoff, model: WindowModel, legs: { before: PerpLeg; after: PerpLeg }, span?: number, steps = 160): { span: number; curves: Curve[] } {
  const s = span ?? Math.max(4 * windowSigma(model), 0.01);
  const xs = new Set<number>();
  for (let i = 0; i <= steps; i++) xs.add(-s + (2 * s * i) / steps);
  const eps = s / 1e4;
  for (const leg of [legs.before, legs.after]) {
    if (!(leg.distance > 0) || leg.distance > s) continue;
    const at = leg.side === "long" ? -leg.distance : leg.distance;
    xs.add(at - eps);
    xs.add(at + eps);
  }
  xs.add(-eps);
  xs.add(0);
  const sorted = [...xs].sort((a, b) => a - b);
  const out: Curve[] = [{ key: "hold", points: sorted.map((m) => [m, p.hold(m)]) }];
  if (p.priced) {
    out.push({ key: "with", points: sorted.map((m) => [m, p.with(m, false)]) });
    if (p.outcomeDriven) out.push({ key: "hit", points: sorted.map((m) => [m, p.with(m, true)]) });
  }
  return { span: s, curves: out };
}
