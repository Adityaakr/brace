/**
 * Input validation for the markets API. Hand-rolled (no schema library) to
 * keep route bundles lean; every check returns a message the client can show.
 */
import type { EventKind } from "@/lib/types";
import type { QuoteRequest, TicketKind } from "./types";
import type { ExecuteRequest } from "./service";

const EVENT_KINDS: EventKind[] = ["jobs", "cpi", "fomc", "fomc-presser", "pce", "gdp", "earnings", "other"];
const TICKET_KINDS: TicketKind[] = ["hedge", "floor", "touch", "window"];
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export class BadRequest extends Error {}

type O = Record<string, unknown>;

const obj = (v: unknown, what: string): O => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new BadRequest(`${what} must be an object`);
  return v as O;
};
const pos = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new BadRequest(`${what} must be a positive number`);
  return v;
};
const optPos = (v: unknown, what: string): number | undefined => (v === undefined || v === null ? undefined : pos(v, what));
const text = (v: unknown, what: string, max = 120): string => {
  if (typeof v !== "string" || !v || v.length > max) throw new BadRequest(`${what} must be a string of 1-${max} chars`);
  return v;
};

export function parseEventKind(v: unknown): EventKind {
  if (typeof v !== "string" || !EVENT_KINDS.includes(v as EventKind)) throw new BadRequest(`kind must be one of ${EVENT_KINDS.join(", ")}`);
  return v as EventKind;
}

export function parseQuoteRequest(raw: unknown): QuoteRequest {
  const o = obj(raw, "body");
  const p = obj(o.position, "position");
  const e = obj(o.event, "event");
  const side = p.side;
  if (side !== "long" && side !== "short") throw new BadRequest("position.side must be long or short");
  const kinds = o.kinds;
  if (kinds !== undefined && (!Array.isArray(kinds) || kinds.some((k) => !TICKET_KINDS.includes(k as TicketKind))))
    throw new BadRequest(`kinds must be a subset of ${TICKET_KINDS.join(", ")}`);
  return {
    position: {
      id: text(p.id, "position.id", 200),
      symbol: text(p.symbol, "position.symbol", 24),
      side,
      size: pos(p.size, "position.size"),
      markPrice: pos(p.markPrice, "position.markPrice"),
      entryPrice: optPos(p.entryPrice, "position.entryPrice"),
      notional: optPos(p.notional, "position.notional"),
    },
    liquidationPrice: pos(o.liquidationPrice, "liquidationPrice"),
    event: {
      id: text(e.id, "event.id"),
      kind: parseEventKind(e.kind),
      releaseAt: pos(e.releaseAt, "event.releaseAt"),
      title: typeof e.title === "string" ? e.title.slice(0, 200) : undefined,
    },
    windowEnd: optPos(o.windowEnd, "windowEnd"),
    kinds: kinds as TicketKind[] | undefined,
    budget: optPos(o.budget, "budget"),
    cover: optPos(o.cover, "cover"),
  };
}

export function parseExecuteRequest(raw: unknown): ExecuteRequest {
  const o = obj(raw, "body");
  const wallet = o.wallet;
  if (wallet !== undefined && (typeof wallet !== "string" || !BASE58.test(wallet))) throw new BadRequest("wallet must be a base58 address");
  const slippageBps = o.slippageBps;
  if (slippageBps !== undefined && (typeof slippageBps !== "number" || slippageBps < 0 || slippageBps > 1000))
    throw new BadRequest("slippageBps must be 0-1000");
  return {
    quote: parseQuoteRequest(o.quote),
    ticketId: text(o.ticketId, "ticketId", 64),
    quotedCost: pos(o.quotedCost, "quotedCost"),
    wallet: wallet as string | undefined,
    slippageBps: slippageBps as number | undefined,
  };
}
