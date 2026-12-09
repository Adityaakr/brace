/**
 * Brace's internal trade log: every transaction Brace built that landed on
 * chain, with what it was (venue, market, side, size, notional, order type,
 * builder tag), so "what is our volume" has an answer. Server only.
 *
 * How a row is trusted:
 *
 * - At build time Brace issues a **record tag**: an HMAC (lib/markets/attest
 *   `hmacToken`, the BRACE_ATTEST_SECRET) over what it built (the
 *   descriptor), for which wallet, bound to the transaction's fingerprint (the
 *   same fingerprint the relay's build token uses, lib/trade/server/guard.ts)
 *   or, for World, to the hash of World's order message.
 * - The relay (/api/trade/send, /api/world/submit) records the row itself once
 *   the transaction confirms (Phoenix) or lands (World, confirmed later by the
 *   reconcile step).
 * - A wallet that sends for itself (sign-and-send) reports the signature to
 *   /api/trade/record. That row is stored as `pending` and counts for nothing
 *   until Brace reads the transaction back from chain and finds it signed by
 *   the tag's wallet, successful, and carrying exactly the instructions Brace
 *   built (`verifyOnChain`). A bogus signature never becomes a trade.
 *
 * The signature is the primary key, so a relay and a report of the same
 * transaction (or a report sent twice) make one row.
 */
import { timingSafeEqual } from "node:crypto";
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import { hmacToken } from "@/lib/markets/attest";
import { fingerprint, resolveInstructions, type ResolvedIx } from "@/lib/trade/server/guard";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { parseMessage, type ParsedMessage } from "@/lib/trade/server/send";
import { statsDb, type Sql } from "./db";

export type TradeVenue = "phoenix" | "world";
export type TradeKind = "order" | "tpsl" | "cancel" | "transfer" | "deposit" | "withdraw" | "activate" | "timeout" | "world-buy";
export type TradeStatus = "pending" | "confirmed" | "failed" | "rejected";
export type TradeSource = "relay" | "reported";

/** What Brace built, as the record tag carries it. Short keys keep the tag small. */
export interface TradeDescriptor {
  venue: TradeVenue;
  kind: TradeKind;
  market?: string | null;
  /** buy/sell for perps, yes/no for World. */
  side?: string | null;
  /** Base units (perps) or contracts (World). */
  size?: number | null;
  /** Expected fill price (perps), limit price, or World's price per contract. */
  price?: number | null;
  /** USD notional: size × price for perps, USDC paid for World, the amount for collateral moves. */
  notional: number;
  orderType?: "market" | "limit" | "post-only" | "trigger" | null;
  reduceOnly?: boolean;
  /** The Flight builder authority the order was routed through, when routed. */
  builder?: string | null;
  builderFeeBps?: number;
  /** The Neutralize play this leg belongs to, when the ticket said so. */
  play?: string | null;
}

interface TagPayload {
  v: 1;
  /** Wallet (fee payer / signer). */
  p: string;
  /** Fingerprint of the built transaction, or World's order message hash. */
  f: string;
  /** Issued at, ms. */
  t: number;
  d: TradeDescriptor;
}

const DOMAIN = "brace.trade.record.v1";
/** A report older than this is refused: a wallet that sent it reports within seconds. */
export const TAG_MAX_AGE_MS = 60 * 60_000;
const MAX_TAG = 1_500;
export const SIGNATURE_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

const clean = (d: TradeDescriptor): TradeDescriptor => {
  const out: TradeDescriptor = { venue: d.venue, kind: d.kind, notional: round(d.notional) };
  if (d.market) out.market = String(d.market).slice(0, 40);
  if (d.side) out.side = String(d.side).slice(0, 8);
  if (d.size != null && Number.isFinite(d.size)) out.size = round(d.size, 9);
  if (d.price != null && Number.isFinite(d.price)) out.price = round(d.price, 9);
  if (d.orderType) out.orderType = d.orderType;
  if (d.reduceOnly) out.reduceOnly = true;
  if (d.builder) out.builder = d.builder;
  if (d.builderFeeBps) out.builderFeeBps = d.builderFeeBps;
  if (d.play) out.play = String(d.play).slice(0, 16);
  return out;
};

function round(n: number, digits = 6): number {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/** A record tag for what Brace just built: `<payload>.<hmac>`. */
export function issueTradeTag(wallet: string, bound: string, d: TradeDescriptor, now = Date.now()): string {
  const payload: TagPayload = { v: 1, p: wallet, f: bound, t: now, d: clean(d) };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${hmacToken(`${DOMAIN}.${body}`)}`;
}

export class TagError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "TagError";
  }
}

/** Check a record tag's MAC and age; returns its payload. */
export function readTradeTag(tag: unknown, now = Date.now(), maxAgeMs = TAG_MAX_AGE_MS): TagPayload {
  if (typeof tag !== "string" || tag.length > MAX_TAG) throw new TagError("record must be the record tag Brace returned with the build.");
  const [body, mac, extra] = tag.split(".");
  if (!body || !mac || extra !== undefined) throw new TagError("Not a record tag Brace issued.", 403);
  const want = Buffer.from(hmacToken(`${DOMAIN}.${body}`));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new TagError("Not a record tag Brace issued.", 403);
  let p: TagPayload;
  try {
    p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TagPayload;
  } catch {
    throw new TagError("Not a record tag Brace issued.", 403);
  }
  if (p?.v !== 1 || typeof p.p !== "string" || typeof p.f !== "string" || typeof p.t !== "number" || !p.d) throw new TagError("Not a record tag Brace issued.", 403);
  if (now - p.t > maxAgeMs) throw new TagError("This record tag is too old.", 410);
  return p;
}

export interface TradeRow {
  signature: string;
  at: Date;
  wallet: string;
  source: TradeSource;
  status: TradeStatus;
  slot?: number | null;
  /** The fingerprint (or World message hash) the tag bound: kept on pending rows so the reconcile job can verify them. */
  bound?: string | null;
  d: TradeDescriptor;
}

/**
 * Insert one trade, or upgrade a pending row to what is now known. Never
 * downgrades a confirmed row; one statement, so a relay and a report racing
 * on the same signature leave one row. Returns false with no database.
 */
export async function recordTrade(row: TradeRow, db?: Sql | null): Promise<boolean> {
  const sql = db === undefined ? await statsDb() : db;
  if (!sql) return false;
  const d = clean(row.d);
  await sql`INSERT INTO brace_trades (signature, at, wallet, venue, kind, market, side, size, price, notional_usd, order_type, reduce_only, builder, builder_fee_bps, play, source, status, slot, bound)
    VALUES (${row.signature}, ${row.at}, ${row.wallet}, ${d.venue}, ${d.kind}, ${d.market ?? null}, ${d.side ?? null}, ${d.size ?? null}, ${d.price ?? null},
      ${d.notional}, ${d.orderType ?? null}, ${!!d.reduceOnly}, ${d.builder ?? null}, ${d.builderFeeBps ?? 0}, ${d.play ?? null}, ${row.source}, ${row.status}, ${row.slot ?? null}, ${row.bound ?? null})
    ON CONFLICT (signature) DO UPDATE SET
      status = CASE WHEN brace_trades.status = 'pending' OR (EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay') THEN EXCLUDED.status ELSE brace_trades.status END,
      slot = COALESCE(brace_trades.slot, EXCLUDED.slot),
      source = CASE WHEN EXCLUDED.source = 'relay' THEN 'relay' ELSE brace_trades.source END,
      -- What the relay saw wins over an earlier report of the same signature.
      wallet = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.wallet ELSE brace_trades.wallet END,
      venue = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.venue ELSE brace_trades.venue END,
      kind = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.kind ELSE brace_trades.kind END,
      market = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.market ELSE brace_trades.market END,
      side = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.side ELSE brace_trades.side END,
      size = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.size ELSE brace_trades.size END,
      price = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.price ELSE brace_trades.price END,
      notional_usd = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.notional_usd ELSE brace_trades.notional_usd END,
      order_type = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.order_type ELSE brace_trades.order_type END,
      reduce_only = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.reduce_only ELSE brace_trades.reduce_only END,
      builder = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.builder ELSE brace_trades.builder END,
      builder_fee_bps = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.builder_fee_bps ELSE brace_trades.builder_fee_bps END,
      play = CASE WHEN EXCLUDED.source = 'relay' AND brace_trades.source <> 'relay' THEN EXCLUDED.play ELSE brace_trades.play END`;
  return true;
}

/** Record without ever failing the caller: a trade that went through must not read as an error because stats could not write. */
export async function recordTradeQuietly(row: TradeRow): Promise<void> {
  try {
    await recordTrade(row);
  } catch (err) {
    console.error("[stats] could not record trade", row.signature.slice(0, 12), err instanceof Error ? err.message : err);
  }
}

interface RpcTx {
  slot: number;
  blockTime: number | null;
  transaction: [string, string];
  meta: { err: unknown; loadedAddresses?: { writable: string[]; readonly: string[] } | null } | null;
}

export type OnChain =
  | { state: "confirmed"; slot: number; at: Date }
  | { state: "pending" }
  | { state: "failed"; slot: number; at: Date; reason: string }
  | { state: "rejected"; reason: string };

/** Every instruction of a confirmed transaction, with the accounts its lookups loaded (from the transaction's meta). */
export function resolveLoaded(m: ParsedMessage, loaded: { writable: string[]; readonly: string[] } | null | undefined): ResolvedIx[] {
  if (!m.lookups.length) return resolveInstructions(m);
  // resolveInstructions wants table → addresses; meta gives the loaded addresses in the same order, so lay them back out per table.
  const tables = new Map<string, string[]>();
  let w = 0;
  let r = 0;
  for (const l of m.lookups) {
    const t: string[] = tables.get(l.table) ?? [];
    for (const i of l.writable) t[i] = loaded?.writable[w++] ?? "";
    tables.set(l.table, t);
  }
  for (const l of m.lookups) {
    const t = tables.get(l.table)!;
    for (const i of l.readonly) t[i] = loaded?.readonly[r++] ?? "";
  }
  return resolveInstructions(m, tables);
}

/**
 * Read a Phoenix transaction back from chain and check it is the one the tag
 * vouches for: it exists, its fee payer and first signer is the tag's wallet,
 * and its instructions (less what wallets add) fingerprint to the tag's.
 * `pending` while the cluster has not confirmed it yet.
 */
export async function verifyOnChain(rpc: RpcClient, signature: string, tag: Pick<TagPayload, "p" | "f">): Promise<OnChain> {
  const tx = await rpc.call<RpcTx | null>(
    "getTransaction",
    [signature, { encoding: "base64", commitment: "confirmed", maxSupportedTransactionVersion: 0 }],
    undefined,
    { timeoutMs: 8_000, retries: 1 },
  );
  if (!tx) return { state: "pending" };
  const at = new Date((tx.blockTime ?? Math.floor(Date.now() / 1000)) * 1000);
  let m: ParsedMessage;
  let firstSig: string | null = null;
  try {
    const decoded = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(tx.transaction[0])));
    const first = Object.values(decoded.signatures)[0];
    firstSig = first ? getBase58Decoder().decode(first) : null;
    m = parseMessage(decoded.messageBytes as unknown as Uint8Array);
  } catch {
    return { state: "rejected", reason: "undecodable" };
  }
  if (firstSig !== signature) return { state: "rejected", reason: "signature mismatch" };
  if (m.keys[0] !== tag.p) return { state: "rejected", reason: "another wallet signed it" };
  let fp: string;
  try {
    fp = fingerprint(m.keys[0], resolveLoaded(m, tx.meta?.loadedAddresses));
  } catch {
    return { state: "rejected", reason: "unresolvable accounts" };
  }
  if (fp !== tag.f) return { state: "rejected", reason: "not the transaction Brace built" };
  if (tx.meta?.err) return { state: "failed", slot: tx.slot, at, reason: JSON.stringify(tx.meta.err).slice(0, 120) };
  return { state: "confirmed", slot: tx.slot, at };
}
