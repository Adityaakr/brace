/**
 * The ranked action list of the Hedge page's risk panel: every play the page
 * can price for this position through this release (Timeout to a suggested
 * leverage, Go flat, Shield, and the selected World cover when it has a live
 * quote), each with its size, its cost, what it does to the 3σ worst case and
 * to the liq odds, and one line of why, ranked by loss avoided per dollar.
 * Pure: every figure comes from a ticket priced by lib/trade/plays.ts.
 */
import type { Ticket } from "@/lib/trade/types";
import type { Method } from "./methods";

export interface ActionInput {
  method: Method;
  ticket: Ticket;
  /** What the action does, sized: "Cut to 5x", "Move $240 in", "Buy 754 contracts". */
  size: string;
  /** False when it cannot be priced now (no quote, nothing to cut); it lists last with its reason. */
  priced: boolean;
}

export interface RankedAction extends ActionInput {
  cost: number;
  worstBefore: number;
  worstAfter: number;
  /** Worst case avoided (3σ), USD, ≥ 0. */
  avoided: number;
  /** Avoided per $1 of cost; Infinity when it costs nothing and avoids something. */
  perDollar: number;
  oddsBefore: number;
  oddsAfter: number;
  why: string;
}

const usd = (v: number) => (Math.abs(v) >= 100 ? `$${Math.round(v).toLocaleString("en-US")}` : `$${v.toFixed(2)}`);
const pct = (p: number) => (p < 0.0001 ? "<0.01%" : p < 0.01 ? `${(p * 100).toPrecision(1)}%` : `${(p * 100).toFixed(1)}%`);

export function rankActions(items: readonly ActionInput[]): RankedAction[] {
  const out = items.map((a): RankedAction => {
    const t = a.ticket;
    const cost = a.priced ? t.cost.total : 0;
    const worstBefore = t.worstCaseWithout;
    const worstAfter = a.priced ? t.worstCase : t.worstCaseWithout;
    const avoided = Math.max(0, worstBefore - worstAfter);
    const perDollar = avoided > 0 ? (cost > 0 ? avoided / cost : Infinity) : 0;
    const oddsBefore = t.before.withEvent;
    const oddsAfter = a.priced ? t.after.withEvent : t.before.withEvent;
    let why: string;
    if (!a.priced) why = t.blockedReason ?? "Not priced at these settings.";
    else if (a.method === "hedge" || a.method === "floor")
      why = `Keeps the full size; cuts the 3σ worst case from ${usd(worstBefore)} to ${usd(worstAfter)} if it pays. Liq odds stay ${pct(oddsBefore)}.`;
    else if (a.method === "shield") why = `Keeps the full size with more margin: liq odds ${pct(oddsBefore)} → ${pct(oddsAfter)} for network fees only.`;
    else if (a.method === "flat") why = `Nothing at risk through the print: liq odds ${pct(oddsBefore)} → ${pct(oddsAfter)}; you miss the move both ways.`;
    else why = `Liq odds ${pct(oddsBefore)} → ${pct(oddsAfter)}, worst case ${usd(worstBefore)} → ${usd(worstAfter)}; you keep part of the move.`;
    return { ...a, cost, worstBefore, worstAfter, avoided, perDollar, oddsBefore, oddsAfter, why };
  });
  return out.sort((a, b) => {
    if (a.priced !== b.priced) return a.priced ? -1 : 1;
    if (a.perDollar !== b.perDollar) return b.perDollar - a.perDollar;
    if (a.oddsAfter !== b.oddsAfter) return a.oddsAfter - b.oddsAfter;
    return a.cost - b.cost;
  });
}
