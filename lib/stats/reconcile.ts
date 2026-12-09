/**
 * The stats reconcile step, run by the minute cron (/api/cron/minute). Each
 * run is bounded and idle runs cost a few indexed queries:
 *
 *  1. Pending trades: one getSignatureStatuses for up to 100 of them. A World
 *     buy Lander landed becomes confirmed or failed from its status. A wallet's
 *     own report is verified with getTransaction (lib/stats/trades.ts
 *     verifyOnChain, at most 20 a run) and becomes confirmed, failed or
 *     rejected. Anything still unseen after 15 minutes is marked failed
 *     (World) or rejected (reports): it never landed.
 *  2. Fills: for confirmed Phoenix orders without a fill yet, read each
 *     wallet's Phoenix trade history once (GET /v1/trader/{wallet}/trades-history,
 *     newest first, at most 3 pages) through the shared Phoenix rate limiter,
 *     and sum the fills whose signature is the order's own: filled size,
 *     filled notional (|size| × price) and fees. An order with no fill after
 *     the history has been read past it (resting limit orders, IOCs that did
 *     not cross) is closed at 0 once it is 10 minutes old or tried 6 times.
 *     Fills of a resting order that happen later in other transactions are not
 *     attributed (they carry another signature).
 *  3. Retention: delete raw events older than EVENT_RETENTION_DAYS, 5,000 a run.
 */
import { fetchJson, mapLimit, newIoStats, type IoStats } from "@/lib/receipts/io";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { statsDb, type Sql } from "./db";
import { EVENT_RETENTION_DAYS } from "./events";
import { verifyOnChain } from "./trades";

const PENDING_BATCH = 100;
const VERIFY_PER_RUN = 20;
const FILL_BATCH = 40;
const MAX_PAGES = 3;
const GIVE_UP_MS = 15 * 60_000;
const FILL_CLOSE_MS = 10 * 60_000;
const FILL_MAX_ATTEMPTS = 6;

export interface ReconcileDeps {
  rpc: RpcClient;
  phoenixApiUrl: string;
  now?: number;
  db?: Sql | null;
  fetchImpl?: typeof fetch;
}

export interface ReconcileReport {
  ok: boolean;
  pending: { checked: number; confirmed: number; failed: number; rejected: number };
  fills: { orders: number; wallets: number; filled: number; closedEmpty: number; phoenixCalls: number };
  pruned: number;
  ms: number;
  error?: string;
}

interface PendingRow {
  signature: string;
  wallet: string;
  venue: string;
  source: string;
  bound: string | null;
  recorded_at: Date;
}

interface FillTodo {
  signature: string;
  wallet: string;
  at: Date;
  fill_attempts: number;
}

interface PhoenixFill {
  signature?: string;
  timestamp?: string;
  baseLotsDelta?: string | number;
  price?: string | number;
  fees?: string | number;
}

export async function reconcileStats(deps: ReconcileDeps): Promise<ReconcileReport | null> {
  const sql = deps.db === undefined ? await statsDb() : deps.db;
  if (!sql) return null;
  const now = deps.now ?? Date.now();
  const t0 = performance.now();
  const report: ReconcileReport = {
    ok: true,
    pending: { checked: 0, confirmed: 0, failed: 0, rejected: 0 },
    fills: { orders: 0, wallets: 0, filled: 0, closedEmpty: 0, phoenixCalls: 0 },
    pruned: 0,
    ms: 0,
  };
  try {
    await settlePending(sql, deps, now, report);
    await settleFills(sql, deps, now, report);
    const pruned = await sql`DELETE FROM brace_events WHERE id IN (
      SELECT id FROM brace_events WHERE at < ${new Date(now - EVENT_RETENTION_DAYS * 86_400_000)} ORDER BY at LIMIT 5000)`;
    // Rejected reports (signatures that were never Brace's) are kept a day for debugging, then dropped.
    const dropped = await sql`DELETE FROM brace_trades WHERE status = 'rejected' AND recorded_at < ${new Date(now - 86_400_000)}`;
    report.pruned = pruned.count + dropped.count;
  } catch (err) {
    report.ok = false;
    report.error = err instanceof Error ? err.message : String(err);
  }
  report.ms = Math.round(performance.now() - t0);
  return report;
}

type Verdict = { sig: string; status: "confirmed" | "failed" | "rejected"; slot: number | null; at: Date | null };

async function settlePending(sql: Sql, deps: ReconcileDeps, now: number, report: ReconcileReport): Promise<void> {
  // Rows Brace's own relay wrote come first, so a flood of unconfirmed reports cannot delay them.
  const rows = await sql<PendingRow[]>`SELECT signature, wallet, venue, source, bound, recorded_at FROM brace_trades
    WHERE status = 'pending' ORDER BY (source = 'reported'), recorded_at LIMIT ${PENDING_BATCH}`;
  if (!rows.length) return;
  report.pending.checked = rows.length;
  const st = await deps.rpc.call<{ value: Array<{ slot: number; err: unknown; confirmationStatus: string | null } | null> }>(
    "getSignatureStatuses",
    [rows.map((r) => r.signature), { searchTransactionHistory: true }],
    undefined,
    { timeoutMs: 8_000, retries: 1 },
  );
  const verdicts: Verdict[] = [];
  let verified = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const s = st.value[i];
    const landed = !!s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized");
    const old = now - r.recorded_at.getTime() > GIVE_UP_MS;
    // A World buy the relay handed to Lander: it carries the order the token bound, so landing is enough.
    if (r.venue === "world" && r.source === "relay") {
      if (landed) verdicts.push({ sig: r.signature, status: s!.err ? "failed" : "confirmed", slot: s!.slot, at: null });
      else if (old) verdicts.push({ sig: r.signature, status: "failed", slot: null, at: null });
      continue;
    }
    // A wallet's own report: the status says it landed; only the transaction itself says it is Brace's.
    if (!landed) {
      if (old) verdicts.push({ sig: r.signature, status: "rejected", slot: null, at: null });
      continue;
    }
    if (!r.bound || verified >= VERIFY_PER_RUN) continue;
    verified++;
    const v = await verifyOnChain(deps.rpc, r.signature, { p: r.wallet, f: r.bound }).catch(() => null);
    if (!v || v.state === "pending") continue;
    if (v.state === "rejected") verdicts.push({ sig: r.signature, status: "rejected", slot: null, at: null });
    else verdicts.push({ sig: r.signature, status: v.state, slot: v.slot, at: v.at });
  }
  if (!verdicts.length) return;
  for (const v of verdicts) report.pending[v.status]++;
  await sql`UPDATE brace_trades t SET status = u.status, slot = COALESCE(t.slot, NULLIF(u.slot, 0)), at = COALESCE(NULLIF(u.at_raw, '')::timestamptz, t.at)
    FROM unnest(${sql.array(verdicts.map((v) => v.sig))}::text[], ${sql.array(verdicts.map((v) => v.status))}::text[],
      ${sql.array(verdicts.map((v) => v.slot ?? 0))}::bigint[], ${sql.array(verdicts.map((v) => (v.at ? v.at.toISOString() : "")))}::text[])
      AS u(sig, status, slot, at_raw)
    WHERE t.signature = u.sig AND t.status = 'pending'`;
}

/** Sum a wallet's fills per signature, for the signatures asked about. Reads pages until it is past `since`. */
export async function fillsFor(
  wallet: string,
  wanted: ReadonlySet<string>,
  since: number,
  o: { phoenixApiUrl: string; fetchImpl?: typeof fetch; stats: IoStats },
): Promise<{ fills: Map<string, { size: number; notional: number; fees: number }>; complete: boolean }> {
  const fills = new Map<string, { size: number; notional: number; fees: number }>();
  let cursor: string | null = null;
  let complete = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url: string = `${o.phoenixApiUrl}/v1/trader/${encodeURIComponent(wallet)}/trades-history?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const j: { data?: PhoenixFill[]; nextCursor?: string | null; hasMore?: boolean } = await fetchJson<{ data?: PhoenixFill[]; nextCursor?: string | null; hasMore?: boolean }>(url, {
      timeoutMs: 8_000,
      retries: 2,
      stats: o.stats,
      ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}),
    });
    const data = j.data ?? [];
    let oldest = Infinity;
    for (const f of data) {
      const t = Date.parse(String(f.timestamp ?? ""));
      if (Number.isFinite(t)) oldest = Math.min(oldest, t);
      if (!f.signature || !wanted.has(f.signature)) continue;
      const size = Math.abs(Number(f.baseLotsDelta) || 0);
      const price = Number(f.price) || 0;
      const cur = fills.get(f.signature) ?? { size: 0, notional: 0, fees: 0 };
      cur.size += size;
      cur.notional += size * price;
      cur.fees += Number(f.fees) || 0;
      fills.set(f.signature, cur);
    }
    if (!j.hasMore || !j.nextCursor || !data.length || oldest < since) {
      complete = true;
      break;
    }
    cursor = j.nextCursor;
  }
  return { fills, complete };
}

async function settleFills(sql: Sql, deps: ReconcileDeps, now: number, report: ReconcileReport): Promise<void> {
  const todo = await sql<FillTodo[]>`SELECT signature, wallet, at, fill_attempts FROM brace_trades
    WHERE status = 'confirmed' AND venue = 'phoenix' AND kind = 'order' AND filled_notional_usd IS NULL AND fill_attempts < ${FILL_MAX_ATTEMPTS}
    ORDER BY fill_checked_at NULLS FIRST, at LIMIT ${FILL_BATCH}`;
  if (!todo.length) return;
  report.fills.orders = todo.length;
  const byWallet = new Map<string, FillTodo[]>();
  for (const t of todo) byWallet.set(t.wallet, [...(byWallet.get(t.wallet) ?? []), t]);
  report.fills.wallets = byWallet.size;
  const stats = newIoStats();
  const groups = [...byWallet.entries()];
  const results = await mapLimit(groups, 3, async ([wallet, orders]) => {
    const since = Math.min(...orders.map((x) => x.at.getTime())) - 60_000;
    return { orders, ...(await fillsFor(wallet, new Set(orders.map((x) => x.signature)), since, { phoenixApiUrl: deps.phoenixApiUrl, fetchImpl: deps.fetchImpl, stats })) };
  });
  report.fills.phoenixCalls = stats.calls;
  const sigs: string[] = [];
  const size: number[] = [];
  const notional: number[] = [];
  const fees: number[] = [];
  const done: boolean[] = [];
  const counted: boolean[] = [];
  for (const [i, r] of results.entries()) {
    if (!r.ok) {
      // The read failed (Phoenix busy or down): not an attempt, and never a 0 fill. The orders only
      // move to the back of the queue, so a wallet whose history will not load cannot hold it.
      for (const o of groups[i]![1]) {
        sigs.push(o.signature);
        size.push(0);
        notional.push(0);
        fees.push(0);
        done.push(false);
        counted.push(false);
      }
      continue;
    }
    const { orders, fills, complete } = r.value;
    for (const o of orders) {
      const f = fills.get(o.signature);
      const age = now - o.at.getTime();
      const close = !!f || (complete && age > FILL_CLOSE_MS) || o.fill_attempts + 1 >= FILL_MAX_ATTEMPTS;
      if (f) report.fills.filled++;
      else if (close) report.fills.closedEmpty++;
      sigs.push(o.signature);
      size.push(f?.size ?? 0);
      notional.push(f?.notional ?? 0);
      fees.push(f?.fees ?? 0);
      done.push(close);
      counted.push(true);
    }
  }
  if (!sigs.length) return;
  // One statement for the whole batch: a closed order gets its fill (0 when none), an open one only another attempt.
  await sql`UPDATE brace_trades t SET
      fill_attempts = t.fill_attempts + CASE WHEN u.counted THEN 1 ELSE 0 END,
      fill_checked_at = ${new Date(now)},
      filled_size = CASE WHEN u.done THEN u.size ELSE t.filled_size END,
      filled_notional_usd = CASE WHEN u.done THEN u.notional ELSE t.filled_notional_usd END,
      fees_usd = CASE WHEN u.done THEN u.fees ELSE t.fees_usd END
    FROM unnest(${sql.array(sigs)}::text[], ${sql.array(size)}::float8[], ${sql.array(notional)}::float8[], ${sql.array(fees)}::float8[], ${sql.array(done)}::boolean[], ${sql.array(counted)}::boolean[])
      AS u(sig, size, notional, fees, done, counted)
    WHERE t.signature = u.sig`;
}
