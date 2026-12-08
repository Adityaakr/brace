"use client";

import { useCallback, useEffect, useState } from "react";
import type { CoverQuote } from "@/lib/trade/plays";
import type { TicketSeed } from "@/lib/trade/seed";
import type { GateDecision, QuoteRequest, QuoteResponse, Ticket as MarketTicket, VenueStatus } from "@/lib/markets/types";
import { fromBase64, toBase64 } from "@/lib/trade/client";
import { humanizeWalletError } from "@/lib/trade/errors";
import { signWithBrace } from "@/lib/wallet/signer";

export interface CoverState {
  loading: boolean;
  error: string | null;
  ticket: MarketTicket | null;
  gate: GateDecision | null;
  venues: VenueStatus[];
  skipped: string | null;
  quoteRequest: QuoteRequest | null;
}

const VENUE: Record<string, string> = { kalshi: "Kalshi", world: "World", dflow: "DFlow" };

/**
 * Map a markets ticket + gate onto the ticket math's CoverQuote. Mirrors
 * lib/markets/cover.ts toCoverQuote, which cannot be imported here because it
 * pulls the server-side quote service into the client bundle.
 */
export function toCoverQuote(t: MarketTicket, gate: GateDecision | null): CoverQuote {
  const contracts = t.legs.reduce((a, l) => a + l.contracts, 0);
  const allowed = !!gate?.allowed && gate.mode !== "none";
  const main = t.legs[0];
  return {
    venue: VENUE[t.venue] ?? t.venue,
    marketId: t.id,
    title: t.title,
    outcome: !main ? t.title : t.legs.length === 1 ? main.label : `${t.legs.length}-strike ladder, ${main.label} → liquidation`,
    contracts,
    premium: t.cost,
    payout: t.maxPayout,
    impliedProbability: t.impliedPayoutOdds,
    executable: allowed && t.fill !== "none",
    blockedReason: allowed ? (t.fill === "none" ? "No depth on the book right now." : null) : (gate?.reasons[0] ?? "Quote only here."),
    expiresAt: t.expiresAt,
  };
}

/**
 * Live hedge/floor quote from brace-markets (Kalshi/World, sized from depth,
 * jurisdiction-gated), refreshed when the ticket inputs change.
 */
export function useCover(kind: "hedge" | "floor" | null, seed: TicketSeed, liquidationPrice: number, windowEnd: number) {
  const [state, setState] = useState<CoverState>({
    loading: false,
    error: null,
    ticket: null,
    gate: null,
    venues: [],
    skipped: null,
    quoteRequest: null,
  });
  const [nonce, setNonce] = useState(0);
  const p = seed.position;

  useEffect(() => {
    if (!kind) return;
    const req: QuoteRequest = {
      position: {
        id: p.id,
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        markPrice: p.markPrice,
        entryPrice: p.entryPrice,
        notional: p.notional,
      },
      liquidationPrice,
      event: { id: seed.event.id, kind: seed.event.kind, releaseAt: seed.event.releaseAt, title: seed.event.title },
      windowEnd,
      // A touch contract is a floor that pays on the path; use it when no ladder trades.
      kinds: kind === "floor" ? ["floor", "touch"] : [kind],
    };
    const ac = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch("/api/markets/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
      signal: ac.signal,
    })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as Partial<QuoteResponse> & { error?: string };
        if (!r.ok) throw new Error(j.error ?? `Quote service error (${r.status}).`);
        const ticket = pickCover(j.tickets ?? [], kind);
        setState({
          loading: false,
          error: null,
          ticket,
          gate: ticket ? (j.gate?.[ticket.venue] ?? null) : null,
          venues: j.venues ?? [],
          skipped: ticket ? null : (j.skipped?.find((x) => x.kind === kind)?.reason ?? "No venue lists a contract for this yet."),
          quoteRequest: req,
        });
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e), ticket: null }));
      });
    return () => ac.abort();
  }, [kind, p, seed.event, liquidationPrice, windowEnd, nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, refresh };
}

/** Cheapest ticket of the kind; for Floor, a touch contract when no ladder floor exists. */
export function pickCover(tickets: MarketTicket[], kind: "hedge" | "floor"): MarketTicket | null {
  const best = (k: MarketTicket["kind"]) => tickets.filter((t) => t.kind === k).sort((a, b) => a.cost - b.cost)[0];
  return (kind === "hedge" ? best("hedge") : (best("floor") ?? best("touch"))) ?? null;
}

export type CoverResult = { kind: "external"; url: string } | { kind: "signed"; signatures: string[] };

/**
 * Execute a cover ticket via brace-markets: it re-quotes and re-gates on the
 * server, then returns either a venue deep link or unsigned transactions that
 * the user's wallet signs and brace-markets submits.
 */
export async function executeCover(args: {
  quoteRequest: QuoteRequest;
  ticket: MarketTicket;
  wallet: string;
  slippageBps?: number;
}): Promise<CoverResult> {
  const res = await fetch("/api/markets/execute", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      quote: args.quoteRequest,
      ticketId: args.ticket.id,
      quotedCost: args.ticket.cost,
      wallet: args.wallet,
      slippageBps: args.slippageBps ?? 200,
    }),
  });
  const j = (await res.json().catch(() => ({}))) as {
    error?: string;
    plan?:
      | { mode: "external"; url: string }
      | { mode: "sign"; transactions: { leg: string; base64: string }[] };
  };
  if (!res.ok || !j.plan) throw new Error(j.error ?? `Execute failed (${res.status}).`);
  if (j.plan.mode === "external") return { kind: "external", url: j.plan.url };
  const signatures: string[] = [];
  for (const tx of j.plan.transactions) {
    let signed: Uint8Array;
    try {
      signed = await signWithBrace(fromBase64(tx.base64), { owner: args.wallet });
    } catch (e) {
      throw new Error(humanizeWalletError(e).message);
    }
    const sub = await fetch("/api/markets/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signed: toBase64(signed) }),
    });
    const sj = (await sub.json().catch(() => ({}))) as { signature?: string; error?: string };
    if (!sub.ok || !sj.signature) throw new Error(sj.error ?? `Submit failed (${sub.status}).`);
    signatures.push(sj.signature);
  }
  return { kind: "signed", signatures };
}
