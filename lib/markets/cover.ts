/**
 * Adapter for brace-trade's Neutralize tickets: turns markets tickets into
 * the `CoverQuote` shape lib/trade/plays.ts prices Hedge and Floor with.
 *
 *   const { hedge, floor } = await coverQuotes(req, who);
 *   hedgeTicket(ctx, hedge); floorTicket(ctx, floor);
 */
import type { CoverQuote } from "@/lib/trade/plays";
import { quoteTickets, type Who } from "./service";
import type { GateDecision, QuoteRequest, Ticket, VenueId } from "./types";
import { VENUE_NAMES } from "./geo";

export function toCoverQuote(t: Ticket, gate: GateDecision | undefined): CoverQuote {
  const main = t.legs[0];
  return {
    venue: VENUE_NAMES[t.venue as VenueId] ?? t.venue,
    marketId: t.legs.map((l) => l.marketTicker).join(","),
    title: t.title,
    outcome: t.legs.length === 1 ? main.label : `${t.legs.length}-strike ladder, ${main.label} → liquidation`,
    contracts: t.legs.reduce((a, l) => a + l.contracts, 0),
    premium: t.cost,
    payout: t.maxPayout,
    impliedProbability: t.impliedPayoutOdds,
    executable: gate?.allowed ?? false,
    blockedReason: gate?.allowed ? null : (gate?.reasons[0] ?? "Quote only: buying is not available here."),
    expiresAt: t.expiresAt,
  };
}

/** The cheapest Hedge and Floor for a position through an event, as CoverQuotes. */
export async function coverQuotes(req: QuoteRequest, who: Who): Promise<{ hedge: CoverQuote | null; floor: CoverQuote | null; tickets: Ticket[] }> {
  const res = await quoteTickets({ ...req, kinds: req.kinds ?? ["hedge", "floor", "touch"] }, who);
  const best = (k: Ticket["kind"]) => res.tickets.filter((t) => t.kind === k).sort((a, b) => a.cost - b.cost)[0];
  const h = best("hedge");
  // A touch contract is a floor that pays on the path; use it when no ladder trades.
  const f = best("floor") ?? best("touch");
  return {
    hedge: h ? toCoverQuote(h, res.gate[h.venue]) : null,
    floor: f ? toCoverQuote(f, res.gate[f.venue]) : null,
    tickets: res.tickets,
  };
}
