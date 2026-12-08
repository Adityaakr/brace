/**
 * The Hedge page's history panels, from the backtest's past release windows
 * (lib/hedge/moves.ts; T−30 to T+60 around each release, the calculator's own
 * window):
 *
 *  - eventRisk: how far the market went against this side in each past
 *    release of the kind, against its quiet controls, and how often that
 *    would have reached today's liquidation distance.
 *  - replay: the selected play run through every one of those windows at
 *    today's size, leverage and cost, against holding as is, with summary
 *    metrics (liquidations, hit rate, cost, saved, worst case, drawdown).
 *
 * Pure. Each window is scored on its realized path: the position is
 * liquidated when the window's low (long) or high (short) reaches the
 * liquidation distance, and otherwise marked at the window's close. A cover
 * pays on what settles it: a Fed bracket on the decision the Fed announced
 * (lib/hedge/fed.ts), an hourly floor on the window's close against the
 * position.
 */
import { bracketLands, fedChangeAt } from "@/lib/hedge/fed";
import type { ReleaseHistory, WindowMove } from "@/lib/hedge/moves";
import { histogram, quantile, type Bin } from "@/lib/hedge/stats";
import type { CoverQuote } from "@/lib/trade/plays";
import type { PlayKind } from "@/lib/trade/types";
import { coverPays, type Payoff, type PerpLeg } from "./payoff";

type Side = "long" | "short";

/** The worst move against `side` inside a window, ≥ 0 (a fraction of the open). */
export const adverse = (w: Pick<WindowMove, "low" | "high">, side: Side): number => Math.max(0, side === "long" ? -w.low : w.high);

/** P&L of a perp through one past window: the whole collateral if the path reached liquidation, else marked at the close. */
export function windowPnl(leg: PerpLeg, w: Pick<WindowMove, "low" | "high" | "close">): { pnl: number; liquidated: boolean } {
  if (!(leg.notional > 0)) return { pnl: 0, liquidated: false };
  if (adverse(w, leg.side) >= leg.distance) return { pnl: -leg.collateral, liquidated: true };
  return { pnl: (leg.side === "long" ? 1 : -1) * leg.notional * w.close, liquidated: false };
}

export interface EventRisk {
  n: number;
  quietN: number;
  /** Median and 90th percentile of the worst move against the side, release windows. */
  median: number;
  p90: number;
  max: { move: number; id: string; at: number } | null;
  quietMedian: number | null;
  /** Release-window median over quiet-window median. */
  ratio: number | null;
  /** Windows whose path reached today's liquidation distance, release and quiet. */
  touched: number;
  quietTouched: number;
  /** Windows that went further against the side than the model's 1σ and 3σ window move. */
  beyond1: number;
  beyond3: number;
  /** Median absolute close-to-open move. */
  medianClose: number;
  /** Histogram of the worst move against the side, release and quiet, on the same bins. */
  bins: Bin[];
  quietBins: Bin[];
  /** Upper edge of the histogram, fraction. */
  top: number;
}

/**
 * The release's historical move distribution for one side: the data the
 * event-risk chart draws and the stats beside it. `sd` is the model's 1σ
 * window move (diffusion plus jump), `distance` today's liquidation distance.
 */
export function eventRisk(h: ReleaseHistory, side: Side, distance: number, sd: number, bins = 16): EventRisk {
  const ev = h.event.map((w) => adverse(w, side));
  const qu = h.quiet.map((w) => adverse(w, side));
  const sorted = [...ev].sort((a, b) => a - b);
  const qs = [...qu].sort((a, b) => a - b);
  let max: EventRisk["max"] = null;
  h.event.forEach((w, i) => {
    if (!max || ev[i]! > max.move) max = { move: ev[i]!, id: w.id, at: w.at };
  });
  const median = quantile(sorted, 0.5);
  const quietMedian = qs.length ? quantile(qs, 0.5) : null;
  // The axis reaches the largest of: the worst past move, the 3σ move, today's liq distance (when near).
  const reach = Math.max(sorted[sorted.length - 1] ?? 0, 3 * sd, Math.min(distance, 2 * Math.max(sorted[sorted.length - 1] ?? 0, 3 * sd)));
  const top = niceTop(reach * 1.05);
  return {
    n: ev.length,
    quietN: qu.length,
    median,
    p90: quantile(sorted, 0.9),
    max,
    quietMedian,
    ratio: quietMedian && quietMedian > 0 ? median / quietMedian : null,
    touched: ev.filter((x) => x >= distance).length,
    quietTouched: qu.filter((x) => x >= distance).length,
    beyond1: ev.filter((x) => x > sd).length,
    beyond3: ev.filter((x) => x > 3 * sd).length,
    medianClose: quantile(
      h.event.map((w) => Math.abs(w.close)).sort((a, b) => a - b),
      0.5,
    ),
    bins: histogram(ev, 0, top, bins),
    quietBins: histogram(qu, 0, top, bins),
    top,
  };
}

/** A round axis end at or above x (fractions: 0.5%, 1%, 2%, 2.5%, 5%, …). */
export function niceTop(x: number): number {
  if (!(x > 0)) return 0.01;
  const mag = 10 ** Math.floor(Math.log10(x));
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * mag).find((v) => v >= x - 1e-12) ?? 10 * mag);
}

export interface ReplayPlay {
  play: PlayKind;
  /** The position through the window, held as is and with the play. */
  before: PerpLeg;
  after: PerpLeg;
  /** The play's all-in cost today, charged once per window. 0 when the play is not priced. */
  cost: number;
  /** The live cover quote (Hedge, Floor), null otherwise. */
  quote: CoverQuote | null;
  /** False when there is nothing to replay (no quote, or a play that cannot run). */
  priced: boolean;
}

export interface ReplayEvent {
  id: string;
  at: number;
  hold: number;
  with: number;
  liqHeld: boolean;
  liqWith: boolean;
  /** Cover plays: whether it paid; null for Timeout, Go flat and Shield. */
  paid: boolean | null;
  /** Hedge: the decision the Fed announced, bps. */
  decisionBps: number | null;
}

export interface ReplaySummary {
  n: number;
  liqHeld: number;
  liqWith: number;
  /** Cover plays: windows it paid in. Others: windows where the play beat holding. */
  hits: number;
  hitRate: number;
  costEach: number;
  costTotal: number;
  /** Mean of (with − held) per window: the play's average effect, net of cost. */
  avgSaved: number;
  worstHeld: number;
  worstWith: number;
  totalHeld: number;
  totalWith: number;
  /** Largest peak-to-trough fall of the cumulative P&L, ≥ 0. */
  ddHeld: number;
  ddWith: number;
  /** Liquidations held as is that the play turned into something smaller. */
  liqAvoided: number;
}

export interface Replay {
  events: ReplayEvent[];
  summary: ReplaySummary;
  /** Why the play's own leg was not replayed (no quote, a cover the history cannot settle); null when it was. */
  limit: string | null;
}

/** Largest peak-to-trough fall of a running total (the start counts as a peak at 0). */
export function maxDrawdown(pnls: readonly number[]): number {
  let cum = 0;
  let peak = 0;
  let dd = 0;
  for (const x of pnls) {
    cum += x;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
  }
  return dd;
}

/**
 * The play through every past window at today's geometry and cost. A Hedge
 * replays only through Fed decisions in lib/hedge/fed.ts's span (it pays on
 * the decision); without a live quote a cover replays as held, and `limit`
 * says so.
 */
export function replay(h: ReleaseHistory, p: ReplayPlay): Replay {
  const cover = p.play === "hedge" || p.play === "floor";
  let limit: string | null = null;
  if (!p.priced) limit = cover ? "No live quote, so only holding is replayed." : "The play cannot run at these settings, so only holding is replayed.";
  else if (p.play === "hedge" && h.kind !== "fomc") limit = "A decision hedge pays on a Fed decision; this release is not one.";
  const live = p.priced && limit === null;
  const events: ReplayEvent[] = [];
  for (const w of h.event) {
    const held = windowPnl(p.before, w);
    let withPnl = held.pnl;
    let liqWith = held.liquidated;
    let paid: boolean | null = null;
    let decisionBps: number | null = null;
    if (live) {
      if (cover) {
        const payout = p.quote?.payout ?? 0;
        if (p.play === "hedge") {
          decisionBps = fedChangeAt(w.at);
          const lands = decisionBps === null ? null : bracketLands(p.quote?.outcome ?? "", decisionBps);
          if (lands === null) continue; // a decision the record does not cover is left out, not guessed
          paid = lands;
        } else paid = !!coverPays("floor", p.before.side, w.close);
        withPnl = held.pnl - p.cost + (paid ? payout : 0);
      } else {
        const a = windowPnl(p.after, w);
        withPnl = a.pnl - p.cost;
        liqWith = a.liquidated;
      }
    }
    events.push({ id: w.id, at: w.at, hold: held.pnl, with: withPnl, liqHeld: held.liquidated, liqWith, paid, decisionBps });
  }
  const n = events.length;
  const sum = (f: (e: ReplayEvent) => number) => events.reduce((s, e) => s + f(e), 0);
  const hits = live ? events.filter((e) => (cover ? e.paid === true : e.with > e.hold + 1e-9)).length : 0;
  return {
    events,
    limit,
    summary: {
      n,
      liqHeld: events.filter((e) => e.liqHeld).length,
      liqWith: events.filter((e) => e.liqWith).length,
      hits,
      hitRate: n ? hits / n : 0,
      costEach: live ? p.cost : 0,
      costTotal: live ? p.cost * n : 0,
      avgSaved: n ? sum((e) => e.with - e.hold) / n : 0,
      worstHeld: n ? Math.min(...events.map((e) => e.hold)) : 0,
      worstWith: n ? Math.min(...events.map((e) => e.with)) : 0,
      totalHeld: sum((e) => e.hold),
      totalWith: sum((e) => e.with),
      ddHeld: maxDrawdown(events.map((e) => e.hold)),
      ddWith: maxDrawdown(events.map((e) => e.with)),
      liqAvoided: events.filter((e) => e.liqHeld && e.with > e.hold + 1e-9).length,
    },
  };
}

/**
 * The adverse price move from which the play does at least as well as
 * holding (the miss case for a decision hedge, which never catches up on
 * price alone): null when it does not within `span`. Scanned on a fine grid,
 * so it lands within span/steps of the exact point.
 */
export function breakEvenMove(po: Payoff, side: Side, span: number, steps = 800): number | null {
  if (!po.priced) return null;
  const dir = side === "long" ? -1 : 1;
  for (let i = 1; i <= steps; i++) {
    const m = (span * i) / steps;
    if (po.with(dir * m, false) >= po.hold(dir * m) - 1e-9) return m;
  }
  return null;
}
