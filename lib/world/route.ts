/**
 * Shared validation and responses for the /api/world/* route handlers.
 * Every handler runs on the server; the browser never sees World's key or
 * hosts, only prices and unsigned transactions.
 */
import { unstable_rethrow } from "next/navigation";
import { BadRequest } from "@/lib/markets/validate";
import { WorldError } from "./client";
import { LandError } from "./land";
import type { WorldCoverRequest } from "./types";

export const NO_STORE = { "cache-control": "private, no-store" };

const TICKER = /^[A-Z0-9][A-Z0-9._-]{2,63}$/;
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVENT_ID = /^[a-z0-9][a-z0-9-]{2,79}$/;
const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

export function parseTicker(v: unknown): string {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  if (!TICKER.test(s)) throw new BadRequest("ticker must be a World ticker like WXFEDTARGET-26DEC");
  return s;
}

export function parseWallet(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!WALLET.test(s)) throw new BadRequest("wallet must be a Solana address");
  return s;
}

export function parseSignature(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!SIG.test(s)) throw new BadRequest("sig must be a Solana transaction signature");
  return s;
}

export function parseCoverRequest(raw: unknown, opts: { wallet: boolean }): WorldCoverRequest {
  const o = (raw ?? {}) as Record<string, unknown>;
  if (o.kind !== "hedge" && o.kind !== "floor" && o.kind !== "updown") throw new BadRequest("kind must be hedge, floor or updown");
  if (o.side !== "long" && o.side !== "short") throw new BadRequest("side must be long or short");
  const eventId = typeof o.eventId === "string" ? o.eventId.trim() : "";
  if (!EVENT_ID.test(eventId)) throw new BadRequest("eventId must be a Brace event id");
  const spendUsd = o.spendUsd === undefined || o.spendUsd === null ? undefined : Number(o.spendUsd);
  if (spendUsd !== undefined && (!Number.isFinite(spendUsd) || spendUsd < 1 || spendUsd > 25_000)) throw new BadRequest("spendUsd must be between 1 and 25000");
  // A spend-sized order needs no payout target; it is echoed as the spend.
  const payoutUsd = o.payoutUsd === undefined && spendUsd !== undefined ? spendUsd : Number(o.payoutUsd);
  if (!Number.isFinite(payoutUsd) || payoutUsd < 1 || payoutUsd > 250_000) throw new BadRequest("payoutUsd must be between 1 and 250000");
  if (o.outcome !== undefined && o.outcome !== "yes" && o.outcome !== "no") throw new BadRequest("outcome must be yes or no");
  const slippageBps = o.slippageBps === undefined ? 100 : Number(o.slippageBps);
  if (!Number.isInteger(slippageBps) || slippageBps < 10 || slippageBps > 1000) throw new BadRequest("slippageBps must be 10–1000");
  const symbol = typeof o.symbol === "string" && /^[A-Za-z0-9-]{1,24}$/.test(o.symbol) ? o.symbol : undefined;
  if (o.kind === "floor" && !symbol) throw new BadRequest("symbol is required for a floor");
  const market = o.market === undefined || o.market === null ? undefined : parseTicker(o.market);
  if (o.kind === "updown" && !market) throw new BadRequest("market is required for an Up/Down buy");
  return {
    kind: o.kind,
    side: o.side,
    eventId,
    payoutUsd,
    ...(spendUsd !== undefined ? { spendUsd: Math.round(spendUsd * 100) / 100 } : {}),
    ...(o.outcome === "yes" || o.outcome === "no" ? { outcome: o.outcome } : {}),
    slippageBps,
    symbol,
    market,
    wallet: opts.wallet ? parseWallet(o.wallet) : undefined,
  };
}

export function worldErrorResponse(err: unknown, tag = "world"): Response {
  unstable_rethrow(err);
  if (err instanceof BadRequest) return Response.json({ error: err.message, code: "bad-request" }, { status: 400, headers: NO_STORE });
  if (err instanceof LandError) return Response.json({ error: err.message, code: "bad-signed" }, { status: 400, headers: NO_STORE });
  if (err instanceof WorldError) {
    const headers = err.status === 503 ? { ...NO_STORE, "retry-after": "5" } : NO_STORE;
    return Response.json({ error: err.message, code: err.code, upstream: err.upstreamCode ?? null }, { status: err.status, headers });
  }
  console.error(`[${tag}]`, err);
  return Response.json({ error: "Something went wrong.", code: "internal" }, { status: 500, headers: NO_STORE });
}
