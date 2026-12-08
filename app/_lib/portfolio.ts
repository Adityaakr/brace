/**
 * The portfolio, from Phoenix's own trader endpoints (the ones its app and
 * the Rise SDK read), never from samples:
 *
 *   summary   GET /v1/trader/state/{owner}            (lib/phoenix getAccount, 15 s cache)
 *             GET /v1/users/{owner}/pnl                (hourly or 4-hourly cumulative PnL, fees, funding)
 *             GET /v1/users/{owner}/collateral-totals  (deposited / withdrawn)
 *   tabs      GET /v1/trader/{owner}/trades-history    (fills)
 *             GET /v1/trader/{owner}/order-history     (?orderStatus=active for open orders)
 *             GET /v1/trader/{owner}/funding-history
 *             GET /v1/trader/{owner}/collateral-history-v2 (deposits, withdrawals, transfers)
 *
 * Phoenix rate-limits these per IP, so each good read is a `use cache` entry
 * (30 s) shared by every request for that wallet, and a tab's history is
 * read only when that tab is open. A failed read is tried twice, is cached
 * for a few seconds only (so the next visit asks again), and falls back to
 * the last good copy this server read in the past 30 minutes, labelled with
 * its time. With no copy at all it is null: the page says Phoenix did not
 * answer and offers a retry, never an empty list and never a crash.
 */
import { cacheLife, cacheTag } from "next/cache";
import { PHOENIX_API } from "@/lib/phoenix";

export interface Fill {
  at: number;
  symbol: string;
  side: "buy" | "sell";
  size: number;
  price: number;
  notional: number;
  fee: number;
  realizedPnl: number;
  liquidity: string;
  type: string;
  /** The fill shrank the position (a close, partial close or liquidation). */
  closes: boolean;
  /** Phoenix closed it: a liquidation, not the trader's own order. */
  liquidation: boolean;
  signature: string;
}

export interface FundingRow {
  at: number;
  symbol: string;
  /** Positive: received. */
  payment: number;
  /** Hourly rate, percent. */
  ratePct: number;
  size: number;
  side: "long" | "short";
}

export interface Transfer {
  at: number;
  kind: string;
  asset: string;
  amountUsd: number;
  subaccount: number;
  signature: string;
}

export interface OrderRow {
  seq: string;
  symbol: string;
  status: string;
  side: "buy" | "sell";
  price: number;
  size: number;
  remaining: number;
  filled: number;
  reduceOnly: boolean;
  stop: boolean;
  placedAt: number | null;
  completedAt: number | null;
}

export interface PnlPoint {
  t: number;
  /** Realized + unrealized PnL since the series start, USD. */
  pnl: number;
  fees: number;
  funding: number;
}

export interface Summary {
  pnl: PnlPoint[] | null;
  /** Phoenix's PnL history did not answer (and no recent copy was kept): not the same as an account with no hourly points yet. */
  pnlFailed: boolean;
  totals: { deposited: number; withdrawn: number } | null;
}

type Got<T> = { ok: true; data: T; at: number } | { ok: false };

/** One Phoenix GET, cached 30 s across requests when it succeeds and only a few seconds when it fails. */
/** Phoenix's answer for a wallet it has no user for: `404 {"error":"User not found"}` (read Dec 8 2026). Any other 404 is a failure. */
export function userNotFound(body: unknown): boolean {
  return !!body && typeof body === "object" && /^user not found$/i.test(String((body as { error?: unknown }).error ?? ""));
}

async function pxCached<T>(path: string): Promise<Got<T>> {
  "use cache";
  cacheTag("phoenix-trader");
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 400));
    try {
      const r = await fetch(`${PHOENIX_API}${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(6000) });
      if (r.status === 404 && userNotFound(await r.json().catch(() => null))) {
        // Phoenix has no history for this wallet yet (never traded, or too new): an answer, not a failure.
        cacheLife({ stale: 15, revalidate: 30, expire: 120 });
        return { ok: true, data: {} as T, at: Date.now() };
      }
      if (!r.ok) continue;
      const j = (await r.json()) as unknown;
      if (j && typeof j === "object" && !Array.isArray(j) && "error" in j) continue;
      cacheLife({ stale: 15, revalidate: 30, expire: 600 });
      return { ok: true, data: j as T, at: Date.now() };
    } catch {
      /* timeout or network: try once more */
    }
  }
  // A failure is not worth keeping: the next request asks Phoenix again.
  cacheLife({ stale: 0, revalidate: 1, expire: 5 });
  return { ok: false };
}

/** A history read: the data, when Phoenix answered it, and whether it is an older copy kept because Phoenix is failing now. */
export interface Read<T> {
  data: T;
  at: number;
  stale: boolean;
}

/** How long a last good copy may stand in for a failing Phoenix read. */
export const KEEP_MS = 30 * 60_000;
const kept = new Map<string, { data: unknown; at: number }>();

/** One Phoenix GET with the last good copy as a fallback; null only when Phoenix fails and this server has no copy. */
async function px<T>(path: string): Promise<Read<T> | null> {
  const got = await pxCached<T>(path);
  if (got.ok) {
    kept.delete(path);
    kept.set(path, { data: got.data, at: got.at });
    if (kept.size > 400) kept.delete(kept.keys().next().value as string);
    return { data: got.data, at: got.at, stale: false };
  }
  const copy = kept.get(path);
  return copy && Date.now() - copy.at <= KEEP_MS ? { data: copy.data as T, at: copy.at, stale: true } : null;
}

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(x) ? x : 0;
};
const ts = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : null;
};
const enc = encodeURIComponent;

type Rec = Record<string, unknown>;

/** The rows of a list answer; anything that is not an array of objects (a changed or truncated answer) reads as none. */
function rows(v: unknown): Rec[] {
  return Array.isArray(v) ? v.filter((x): x is Rec => Boolean(x) && typeof x === "object") : [];
}

export function parseFills(raw: { data?: unknown } | null): Fill[] {
  return rows(raw?.data).map((f) => {
    const delta = n(f.baseLotsDelta);
    const size = Math.abs(delta);
    const price = n(f.price);
    const type = String(f.tradeType ?? f.instructionType ?? "");
    // A close's quote delta is the position's entry cost, not what traded: the value is size × fill price.
    const notional = size > 0 && price > 0 ? size * price : Math.abs(n(f.virtualQuoteLotsDelta));
    const before = f.baseLotsBefore === undefined ? null : Math.abs(n(f.baseLotsBefore));
    const after = f.baseLotsAfter === undefined ? null : Math.abs(n(f.baseLotsAfter));
    return {
      at: ts(f.timestamp) ?? 0,
      symbol: String(f.marketSymbol ?? ""),
      side: delta >= 0 ? "buy" : "sell",
      size,
      price,
      notional,
      fee: n(f.fees),
      realizedPnl: n(f.realizedPnl),
      liquidity: String(f.liquidity ?? ""),
      type,
      closes: before !== null && after !== null ? after < before : n(f.realizedPnl) !== 0,
      liquidation: /liquidat/i.test(type) || /liquidat/i.test(String(f.instructionType ?? "")),
      signature: String(f.signature ?? ""),
    };
  });
}

export function parseFunding(raw: { events?: unknown } | null): FundingRow[] {
  return rows(raw?.events).map((e) => ({
    at: ts(e.timestamp) ?? 0,
    symbol: String(e.symbol ?? ""),
    payment: n(e.fundingPayment),
    ratePct: n(e.fundingRatePercentage),
    size: Math.abs(n(e.positionSize)),
    side: String(e.positionSide ?? "").toLowerCase() === "short" ? "short" : "long",
  }));
}

export function parseTransfers(raw: { data?: unknown } | null): Transfer[] {
  return rows(raw?.data).map((t) => ({
    at: ts(t.timestamp) ?? 0,
    kind: String(t.category ?? ""),
    asset: String(t.symbol ?? ""),
    amountUsd: n(t.valueUsd),
    subaccount: n(t.traderSubaccountIndex),
    signature: String(t.signature ?? ""),
  }));
}

function sideOf(v: unknown): "buy" | "sell" {
  if (typeof v === "number") return v === 0 ? "buy" : "sell";
  const s = String(v).toLowerCase();
  return s.includes("bid") || s.includes("buy") || s === "long" ? "buy" : "sell";
}

export function parseOrders(raw: { data?: unknown } | null): OrderRow[] {
  return rows(raw?.data).map((o) => ({
    seq: String(o.orderSequenceNumber ?? ""),
    symbol: String(o.marketSymbol ?? ""),
    status: String(o.status ?? ""),
    side: sideOf(o.side),
    price: n(o.price),
    size: n(o.baseQty),
    remaining: n(o.remainingBaseQty),
    filled: n(o.filledBaseQty),
    reduceOnly: Boolean(o.isReduceOnly),
    stop: Boolean(o.isStopLoss),
    placedAt: ts(o.placedAt),
    completedAt: ts(o.completedAt),
  }));
}

export function parsePnl(raw: unknown): PnlPoint[] | null {
  const list = rows(raw);
  if (!list.length) return null;
  const pts = list
    .map((p) => ({ t: ts(p.endTime ?? p.timestamp) ?? 0, total: n(p.cumulativePnl) + n(p.unrealizedPnl), fees: n(p.cumulativeTakerFee) + n(p.cumulativeMakerFee), funding: n(p.cumulativeFundingPayment) }))
    .sort((a, b) => a.t - b.t);
  const base = pts[0]!;
  return pts.map((p) => ({ t: p.t, pnl: p.total - base.total, fees: p.fees - base.fees, funding: p.funding - base.funding }));
}

export const RANGES = { "24h": { resolution: "15m", limit: 96 }, "7d": { resolution: "1h", limit: 168 }, "30d": { resolution: "4h", limit: 180 } } as const;
export type Range = keyof typeof RANGES;

export async function getSummary(address: string, range: Range): Promise<Summary> {
  const r = RANGES[range];
  const [pnl, totals] = await Promise.all([
    px<unknown>(`/v1/users/${enc(address)}/pnl?resolution=${r.resolution}&limit=${r.limit}`),
    px<{ totalDeposited?: number; totalWithdrawn?: number }>(`/v1/users/${enc(address)}/collateral-totals`),
  ]);
  return { pnl: parsePnl(pnl?.data ?? null), pnlFailed: pnl === null, totals: totals ? { deposited: n(totals.data.totalDeposited), withdrawn: n(totals.data.totalWithdrawn) } : null };
}

const mapRead = <A, B>(r: Read<A> | null, f: (a: A) => B): Read<B> | null => (r ? { data: f(r.data), at: r.at, stale: r.stale } : null);

export async function getFills(address: string, limit = 100): Promise<Read<Fill[]> | null> {
  return mapRead(await px<{ data?: unknown }>(`/v1/trader/${enc(address)}/trades-history?limit=${limit}`), parseFills);
}
export async function getFunding(address: string, limit = 100): Promise<Read<FundingRow[]> | null> {
  return mapRead(await px<{ events?: unknown }>(`/v1/trader/${enc(address)}/funding-history?limit=${limit}`), parseFunding);
}
export async function getTransfers(address: string, limit = 100): Promise<Read<Transfer[]> | null> {
  return mapRead(await px<{ data?: unknown }>(`/v1/trader/${enc(address)}/collateral-history-v2?limit=${limit}`), parseTransfers);
}
export async function getOrders(address: string, open: boolean, limit = 100): Promise<Read<OrderRow[]> | null> {
  return mapRead(await px<{ data?: unknown }>(`/v1/trader/${enc(address)}/order-history?limit=${limit}${open ? "&orderStatus=active" : ""}`), (raw) => {
    const all = parseOrders(raw);
    return open ? all.filter((o) => o.status === "active" || o.status === "" || o.remaining > 0) : all;
  });
}

/** Volume over a window from the latest fills; `partial` when the window reaches past what was read. */
export function volumeSince(fills: Fill[], since: number, readAll: boolean): { usd: number; partial: boolean } {
  const inside = fills.filter((f) => f.at >= since);
  const oldest = fills.at(-1)?.at ?? 0;
  return { usd: inside.reduce((a, f) => a + f.notional, 0), partial: !readAll && oldest >= since && fills.length > 0 };
}
