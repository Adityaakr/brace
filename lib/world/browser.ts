/**
 * Browser side of a World Hedge or Floor: talks only to Brace's /api/world/*
 * (never to World, never with a key). This is the contract other tickets use,
 * "Fix my odds" option (c) included:
 *
 *   const q = await quoteWorld(req);                     // price only, call every 5 s
 *   const o = await orderWorld(req, wallet, q);          // unsigned tx for this wallet
 *   const signed = await wallet.signTransaction(bytes);  // or signAllTransactions with a Phoenix order
 *   const sig = await submitWorld(signed, wallet);       // Lander adds World's signature
 *   await waitWorldConfirmed(sig, o.lastValidBlockHeight);
 *
 * Client-safe: no env, no server imports.
 */
import type { CoverQuote } from "@/lib/trade/plays";
import { payLine } from "./hedge";
import type { ConfirmState, WorldCoverQuote, WorldCoverRequest, WorldCoverResult } from "./types";

export class WorldBuyError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly fresh: WorldCoverResult | null = null,
  ) {
    super(message);
    this.name = "WorldBuyError";
  }
}

async function post<T>(url: string, body: unknown, signal?: AbortSignal): Promise<{ ok: boolean; status: number; json: T }> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  const json = (await r.json().catch(() => ({}))) as T;
  return { ok: r.ok, status: r.status, json };
}

/** A quote with no wallet and no transaction. */
export async function quoteWorld(req: Omit<WorldCoverRequest, "wallet">, signal?: AbortSignal): Promise<WorldCoverResult> {
  const { ok, json } = await post<Partial<WorldCoverResult> & { error?: string; code?: string }>("/api/world/quote", req, signal);
  if (!ok || !json.state) throw new WorldBuyError(json.error ?? "World quotes are not answering.", json.code ?? "error");
  return json as WorldCoverResult;
}

/** Re-quote for `wallet` and get the unsigned transaction; refuses if World now pays less than accepted. */
export async function orderWorld(req: Omit<WorldCoverRequest, "wallet">, wallet: string, accepted: Pick<WorldCoverQuote, "payUsd" | "getUsd">): Promise<WorldCoverQuote & { transaction: string }> {
  const { ok, json } = await post<(WorldCoverResult & { error?: string; code?: string }) | { error?: string; code?: string }>("/api/world/order", { ...req, wallet, accepted });
  const res = json as WorldCoverResult & { error?: string; code?: string };
  if (ok && res.state === "ok" && res.transaction) return res as WorldCoverQuote & { transaction: string };
  const reason = res.error ?? ("reason" in res ? res.reason : null) ?? "World would not build this order.";
  throw new WorldBuyError(reason, res.code ?? res.state ?? "error", "state" in res && res.state ? res : null);
}

/** Hand the wallet-signed bytes (base64) to Brace, which sends them through World's Lander. */
export async function submitWorld(signedBase64: string, wallet: string): Promise<string> {
  const { ok, json } = await post<{ signature?: string; error?: string; code?: string }>("/api/world/submit", { signed: signedBase64, wallet });
  if (!ok || !json.signature) throw new WorldBuyError(json.error ?? "World's Lander did not take the transaction.", json.code ?? "send-failed");
  return json.signature;
}

export interface Confirmed {
  state: ConfirmState;
  error: string | null;
  explorer: string;
}

/** Poll Brace's confirm route each second until the transaction settles, expires, or `timeoutMs` passes. */
export async function waitWorldConfirmed(signature: string, lastValidBlockHeight: number | null, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Confirmed> {
  const deadline = Date.now() + (opts.timeoutMs ?? 75_000);
  const q = new URLSearchParams({ sig: signature });
  if (lastValidBlockHeight !== null) q.set("lvbh", String(lastValidBlockHeight));
  const explorer = `https://solscan.io/tx/${signature}`;
  while (Date.now() < deadline) {
    if (opts.signal?.aborted) break;
    try {
      const r = await fetch(`/api/world/confirm?${q}`, { cache: "no-store", signal: opts.signal });
      const j = (await r.json().catch(() => ({}))) as { state?: ConfirmState; error?: string | null };
      if (j.state && j.state !== "pending") return { state: j.state, error: j.error ?? null, explorer };
    } catch {
      /* transient: keep polling */
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return { state: "pending", error: "Still confirming: check the transaction on Solscan.", explorer };
}

/** The ticket math's CoverQuote for a World quote, so Neutralize shows the worst case after the hedge. */
export function worldCoverQuote(q: WorldCoverQuote): CoverQuote {
  return {
    venue: "World",
    marketId: q.marketTicker,
    title: payLine(q.payUsd, q.getUsd, q.pays),
    outcome: q.pays,
    contracts: q.contracts,
    premium: q.payUsd,
    payout: q.getUsd,
    impliedProbability: q.price,
    executable: q.executable,
    blockedReason: q.blockedReason,
    expiresAt: q.staleAt,
  };
}

/** Tell any World positions list on the page to refresh. */
export const WORLD_FILLED_EVENT = "brace:world-filled";
export function announceWorldFill(signature: string): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(WORLD_FILLED_EVENT, { detail: { signature } }));
}
