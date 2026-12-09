/**
 * Browser side of a World Hedge or Floor: talks only to Brace's /api/world/*
 * (never to World, never with a key). This is the contract other tickets use,
 * "Fix my odds" option (c) included:
 *
 *   const q = await quoteWorld(req);                     // price only, call every 5 s
 *   const o = await orderWorld(req, wallet, q);          // unsigned tx + token for this wallet
 *   const signed = await wallet.signTransaction(bytes);  // or signAllTransactions with a Phoenix order
 *   const sent = await submitWorld(signed, wallet, o.token, o.transaction); // Lander adds World's signature
 *   await waitWorldConfirmed(sent.signature, sent.lastValidBlockHeight ?? o.lastValidBlockHeight);
 *
 * If submitWorld throws with `expected` set, the transaction may still land:
 * confirm `expected` before offering to buy again.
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
    /** The signed transaction's id when a send failed after signing: it may still land. */
    readonly expected: string | null = null,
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

export type WorldOrder = WorldCoverQuote & { transaction: string; token: string; /** Brace's trade-log tag (lib/stats/trades.ts). */ record?: string };

/**
 * Re-quote for `wallet` and get the unsigned transaction plus the token
 * /api/world/submit needs. Refused if the market changed, or World now pays
 * less or charges more than accepted (past the slippage).
 */
export async function orderWorld(
  req: Omit<WorldCoverRequest, "wallet">,
  wallet: string,
  accepted: Pick<WorldCoverQuote, "payUsd" | "getUsd" | "marketTicker">,
): Promise<WorldOrder> {
  const { ok, json } = await post<(WorldCoverResult & { error?: string; code?: string }) | { error?: string; code?: string }>(
    "/api/world/order",
    { ...req, wallet, accepted: { payUsd: accepted.payUsd, getUsd: accepted.getUsd, marketTicker: accepted.marketTicker } },
    AbortSignal.timeout(20_000),
  );
  const res = json as WorldCoverResult & { error?: string; code?: string; token?: string };
  if (ok && res.state === "ok" && res.transaction && res.token) return res as WorldOrder;
  const reason = res.error ?? ("reason" in res ? res.reason : null) ?? "World would not build this order.";
  throw new WorldBuyError(reason, res.code ?? res.state ?? "error", "state" in res && res.state ? res : null);
}

export interface WorldSent {
  signature: string;
  /** Set when the wallet signed with a newer blockhash: confirm against this height, not the order's. */
  lastValidBlockHeight?: number | null;
}

/**
 * Hand the wallet-signed bytes (base64) to Brace, which sends them through
 * World's Lander. `order` is the unsigned transaction /order returned: with
 * it Brace can relay what a wallet added when it signed (a priority fee,
 * Phantom's Lighthouse guard checks) on top of World's unchanged order.
 */
export async function submitWorld(signedBase64: string, wallet: string, token: string, order?: string, record?: string): Promise<WorldSent> {
  let res: { ok: boolean; json: { signature?: string; expected?: string | null; error?: string; code?: string; lastValidBlockHeight?: number | null } };
  try {
    // Bounded: a hung request is a lost answer (confirmed by id), not a frozen ticket.
    res = await post("/api/world/submit", { signed: signedBase64, wallet, token, ...(order ? { order } : {}), ...(record ? { record } : {}) }, AbortSignal.timeout(45_000));
  } catch {
    // The request may have reached Lander before the connection dropped; the caller cannot know.
    throw new WorldBuyError("Lost the connection while sending to World. Checking whether it landed…", "send-unknown");
  }
  const { ok, json } = res;
  if (!ok || !json.signature) throw new WorldBuyError(json.error ?? "World's Lander did not take the transaction.", json.code ?? "send-failed", null, json.expected ?? null);
  return { signature: json.signature, ...(json.lastValidBlockHeight !== undefined ? { lastValidBlockHeight: json.lastValidBlockHeight } : {}) };
}

/** /api/world/submit's refusals made before anything reaches World's Lander: nothing was sent. */
const NOT_SENT = new Set(["bad-request", "bad-signed", "wallet-modified", "blocked"]);

/**
 * What a failed send means once the wallet has signed: "failed" only when
 * Brace refused before relaying; otherwise the bytes may have reached Lander,
 * so confirm the transaction by its id (Brace's `expected`, else the one read
 * from the signed bytes), or hold the buy when no id is known.
 */
export function sendOutcome(e: unknown, knownId: string | null): { next: "failed" } | { next: "confirm"; id: string } | { next: "hold" } {
  const err = e instanceof WorldBuyError ? e : null;
  if (err && NOT_SENT.has(err.code)) return { next: "failed" };
  const id = err?.expected ?? knownId;
  return id ? { next: "confirm", id } : { next: "hold" };
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

/**
 * A signed transaction's id (its first signature, base58) straight from the
 * wire bytes, so the browser can confirm a send whose answer was lost.
 * Null when the first slot is still empty. No @solana/kit on the client.
 */
export function signedTxId(wire: Uint8Array): string | null {
  if (wire.length < 65 || wire[0] === 0 || wire[0] & 0x80) return null;
  const sig = wire.subarray(1, 65);
  return sig.every((b) => b === 0) ? null : base58(sig);
}

function compactU16(b: Uint8Array, at: number): [value: number, size: number] | null {
  let v = 0;
  for (let i = 0; i < 3; i++) {
    const x = b[at + i];
    if (x === undefined) return null;
    v |= (x & 0x7f) << (7 * i);
    if (!(x & 0x80)) return [v, i + 1];
  }
  return null;
}

/** A wire transaction's recent blockhash bytes (hex), or null when the bytes do not parse. */
export function wireBlockhash(wire: Uint8Array): string | null {
  const sigs = compactU16(wire, 0);
  if (!sigs) return null;
  let o = sigs[1] + 64 * sigs[0];
  if (o >= wire.length) return null;
  if (wire[o] & 0x80) o++;
  o += 3;
  const keys = compactU16(wire, o);
  if (!keys) return null;
  o += keys[1] + 32 * keys[0];
  if (o + 32 > wire.length) return null;
  return Array.from(wire.subarray(o, o + 32), (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The Solscan page of a World transaction (mainnet). */
export const worldExplorer = (signature: string) => `https://solscan.io/tx/${signature}`;

export interface Confirmed {
  state: ConfirmState;
  error: string | null;
  explorer: string;
}

/** One confirm poll may take this long; a stalled connection must not outlive the deadline. */
const POLL_TIMEOUT_MS = 10_000;

/** Poll Brace's confirm route each second until the transaction settles, expires, or `timeoutMs` passes. */
export async function waitWorldConfirmed(signature: string, lastValidBlockHeight: number | null, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Confirmed> {
  const deadline = Date.now() + (opts.timeoutMs ?? 75_000);
  const q = new URLSearchParams({ sig: signature });
  if (lastValidBlockHeight !== null) q.set("lvbh", String(lastValidBlockHeight));
  const explorer = worldExplorer(signature);
  while (Date.now() < deadline) {
    if (opts.signal?.aborted) break;
    // Each poll is bounded (and still follows the caller's signal), so the loop always reaches its deadline.
    const ac = new AbortController();
    const stop = () => ac.abort();
    const timer = setTimeout(stop, Math.min(POLL_TIMEOUT_MS, Math.max(1, deadline - Date.now())));
    opts.signal?.addEventListener("abort", stop, { once: true });
    try {
      const r = await fetch(`/api/world/confirm?${q}`, { cache: "no-store", signal: ac.signal });
      const j = (await r.json().catch(() => ({}))) as { state?: ConfirmState; error?: string | null };
      if (j.state && j.state !== "pending") return { state: j.state, error: j.error ?? null, explorer };
    } catch {
      /* transient or timed out: keep polling */
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", stop);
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
