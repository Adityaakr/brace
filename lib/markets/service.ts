/**
 * The markets service: the functions the app's routes and other modules call.
 *
 *   eventOdds(ev)                      → what the market prices for a slate event
 *   quoteTickets(req, who)             → Hedge / Floor / Touch / Window tickets + per-venue gate
 *   prepareExecute(req, ticketId, who) → re-quote, verify, and return what the client must do
 *
 * `who` carries the request's IP country and the user's attested residence.
 * Nothing here stores anything about the user.
 */
import { gate } from "./geo";
import { Meter } from "./metrics";
import { quote } from "./quote";
import { registry as sharedRegistry, type Registry } from "./registry";
import { toEventOdds } from "./event-odds";
import type { EventOdds, GateDecision, QuoteRequest, QuoteResponse, Ticket, VenueId } from "./types";
import type { ExecutionPlan, SlateEventRef } from "./venue";

export interface Who {
  ipCountry: string | null;
  attestedCountry: string | null;
}

export async function eventOdds(ev: SlateEventRef, reg: Registry = sharedRegistry(), meter = new Meter()): Promise<EventOdds | null> {
  for (const p of reg.active()) {
    try {
      const ec = await p.eventContracts(ev, meter);
      if (ec && ec.contracts.length) return toEventOdds(ev, ec, Date.now());
    } catch {
      // Try the next venue; the caller shows "odds unavailable" if none answers.
    }
  }
  return null;
}

export function gates(who: Who, reg: Registry = sharedRegistry()): Record<VenueId, GateDecision> {
  const out = {} as Record<VenueId, GateDecision>;
  for (const s of reg.statuses()) {
    out[s.venue] = gate({
      venue: s.venue,
      venueState: s.state,
      execution: s.execution,
      ipCountry: who.ipCountry,
      attestedCountry: who.attestedCountry,
    });
  }
  return out;
}

export async function quoteTickets(req: QuoteRequest, who: Who, reg: Registry = sharedRegistry()): Promise<QuoteResponse> {
  const meter = new Meter();
  const { tickets, skipped } = await quote(req, reg.active(), { meter });
  return { tickets, skipped, gate: gates(who, reg), venues: reg.statuses(), cost: meter.summary() };
}

export class ExecuteError extends Error {
  constructor(
    message: string,
    readonly code: "blocked" | "stale" | "moved" | "not-found" | "venue",
    readonly status: number,
    readonly ticket?: Ticket,
  ) {
    super(message);
    this.name = "ExecuteError";
  }
}

export interface ExecuteRequest {
  quote: QuoteRequest;
  /** The ticket the user saw. Its id pins the legs; its cost bounds the price. */
  ticketId: string;
  quotedCost: number;
  wallet?: string;
  /** Slippage tolerance on the total cost, bps; default 200 (2%). */
  slippageBps?: number;
}

/**
 * Re-quote the ticket the user accepted, check they may buy on that venue and
 * that the price has not moved past their tolerance, then ask the venue for an
 * execution plan. Never trusts client-sent prices or legs.
 */
export async function prepareExecute(
  er: ExecuteRequest,
  who: Who,
  reg: Registry = sharedRegistry(),
): Promise<{ ticket: Ticket; plan: ExecutionPlan; gate: GateDecision }> {
  const meter = new Meter();
  const kind = er.ticketId.split("-")[0] as Ticket["kind"];
  const { tickets } = await quote({ ...er.quote, kinds: [kind] }, reg.active(), { meter });
  const fresh = tickets.find((t) => t.id === er.ticketId) ?? null;
  if (!fresh) throw new ExecuteError("That ticket is no longer available. Refresh for a new quote.", "not-found", 409);
  const g = gates(who, reg)[fresh.venue];
  if (!g.allowed) throw new ExecuteError(g.reasons[0] ?? "Buying is not available here.", "blocked", 403, fresh);
  const slippageBps = er.slippageBps ?? 200;
  const limit = er.quotedCost * (1 + slippageBps / 10_000);
  if (fresh.cost > limit + 0.01)
    throw new ExecuteError(
      `The price moved: $${fresh.cost.toFixed(2)} now vs $${er.quotedCost.toFixed(2)} quoted.`,
      "moved",
      409,
      fresh,
    );
  try {
    const plan = await reg.get(fresh.venue).prepareExecution(fresh, { wallet: er.wallet, slippageBps, meter });
    return { ticket: fresh, plan, gate: g };
  } catch (err) {
    throw new ExecuteError(err instanceof Error ? err.message : String(err), "venue", 502, fresh);
  }
}
