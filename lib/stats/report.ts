/**
 * A wallet's own report of a transaction it sent (sign-and-send wallets):
 * verify on chain, then log. See lib/stats/trades.ts for the trust model.
 */
import type { RpcClient } from "@/lib/trade/server/rpc";
import { statsDb, type Sql } from "./db";
import { readTradeTag, recordTrade, SIGNATURE_RE, TagError, verifyOnChain, type OnChain } from "./trades";

export interface ReportDeps {
  rpc: RpcClient;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for the cluster to confirm before answering "pending". */
  waitMs?: number;
  pollMs?: number;
  db?: Sql | null;
}

export type ReportState = "confirmed" | "failed" | "pending" | "rejected";

export interface ReportResult {
  status: number;
  body: { state: ReportState | "invalid"; stored?: boolean; reason?: string; error?: string };
}

/** Unconfirmed reports a wallet may have waiting at once (the reconcile job settles them within 15 minutes). */
export const MAX_PENDING_PER_WALLET = 5;

const SIGS_PER_TAG = 4;
const tagUses = new Map<string, { exp: number; sigs: Set<string> }>();

/** Per instance: at most SIGS_PER_TAG distinct signatures per tag within its hour. */
function takeTagUse(tag: string, signature: string, now: number): boolean {
  if (tagUses.size > 5_000) for (const [k, v] of tagUses) if (v.exp < now) tagUses.delete(k);
  const key = tag.slice(-43);
  const u = tagUses.get(key) ?? { exp: now + 3_600_000, sigs: new Set<string>() };
  tagUses.set(key, u);
  if (u.sigs.has(signature)) return true;
  if (u.sigs.size >= SIGS_PER_TAG) return false;
  u.sigs.add(signature);
  return true;
}

/** Test hook. */
export function resetReportLimitsForTests(): void {
  tagUses.clear();
}

async function pendingReports(wallet: string, now: number, db?: Sql | null): Promise<number> {
  const sql = db === undefined ? await statsDb() : db;
  if (!sql) return 0;
  const [r] = await sql<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM brace_trades
    WHERE wallet = ${wallet} AND status = 'pending' AND source = 'reported' AND recorded_at > ${new Date(now - 15 * 60_000)}`;
  return r?.n ?? 0;
}

export async function reportTrade(body: { signature?: unknown; record?: unknown }, deps: ReportDeps): Promise<ReportResult> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const signature = body.signature;
  if (typeof signature !== "string" || !SIGNATURE_RE.test(signature)) {
    return { status: 400, body: { state: "invalid", error: "signature must be a base58 transaction signature." } };
  }
  let tag;
  try {
    tag = readTradeTag(body.record, now());
  } catch (e) {
    const err = e instanceof TagError ? e : new TagError("Not a record tag Brace issued.", 403);
    return { status: err.status, body: { state: "invalid", error: err.message } };
  }
  // Only Phoenix transactions are verified this way (their fingerprint is the whole instruction list).
  // World buys are logged by /api/world/submit, which saw the exact order Lander accepted.
  if (tag.d.venue !== "phoenix") return { status: 403, body: { state: "invalid", error: "Only Phoenix orders are reported here." } };
  // A tag covers one build; a wallet resends it at most a few times (a new blockhash is a new signature).
  if (!takeTagUse(body.record as string, signature, now())) return { status: 429, body: { state: "invalid", error: "This build was already reported." } };
  // A wallet with this many unconfirmed reports is not landing transactions: no more chain reads for it.
  if ((await pendingReports(tag.p, now(), deps.db)) >= MAX_PENDING_PER_WALLET) return { status: 429, body: { state: "pending", stored: false } };
  const deadline = now() + (deps.waitMs ?? 20_000);
  let seen: OnChain = { state: "pending" };
  for (;;) {
    try {
      seen = await verifyOnChain(deps.rpc, signature, tag);
    } catch {
      seen = { state: "pending" }; // an RPC hiccup is not a verdict
    }
    if (seen.state !== "pending" || now() >= deadline) break;
    await sleep(deps.pollMs ?? 2_000);
  }
  if (seen.state === "rejected") return { status: 422, body: { state: "rejected", reason: seen.reason } };
  const base = { signature, wallet: tag.p, source: "reported" as const, bound: tag.f, d: tag.d };
  if (seen.state !== "pending") {
    const stored = await recordTrade({ ...base, at: seen.at, status: seen.state, slot: seen.slot }, deps.db);
    return { status: 200, body: { state: seen.state, stored } };
  }
  // Unverified: stored only under the wallet's cap, checked and written under one lock per wallet.
  const sql = deps.db === undefined ? await statsDb() : deps.db;
  if (!sql) return { status: 202, body: { state: "pending", stored: false } };
  const stored = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${"brace.report." + tag.p}))`;
    if ((await pendingReports(tag.p, now(), tx as unknown as Sql)) >= MAX_PENDING_PER_WALLET) return false;
    return recordTrade({ ...base, at: new Date(now()), status: "pending" }, tx as unknown as Sql);
  });
  return stored ? { status: 202, body: { state: "pending", stored } } : { status: 429, body: { state: "pending", stored: false } };
}
