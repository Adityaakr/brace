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
 * Phoenix rate-limits these per IP, so each read is a `use cache` entry
 * (30 s) shared by every request for that wallet, and a tab's history is
 * read only when that tab is open. A failed read is an empty list with a
 * note, never a crash.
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
  totals: { deposited: number; withdrawn: number } | null;
}

/** One Phoenix GET, cached 30 s across requests; null on any failure (rate limit, outage, 4xx). */
async function px<T>(path: string): Promise<T | null> {
  "use cache";
  cacheLife({ stale: 15, revalidate: 30, expire: 600 });
  cacheTag("phoenix-trader");
  try {
    const r = await fetch(`${PHOENIX_API}${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const j = (await r.json()) as unknown;
    if (j && typeof j === "object" && !Array.isArray(j) && "error" in j) return null;
    return j as T;
  } catch {
    return null;
  }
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

export function parseFills(raw: { data?: Rec[] } | null): Fill[] {
  return (raw?.data ?? []).map((f) => {
    const delta = n(f.baseLotsDelta);
    return {
      at: ts(f.timestamp) ?? 0,
      symbol: String(f.marketSymbol ?? ""),
      side: delta >= 0 ? "buy" : "sell",
      size: Math.abs(delta),
      price: n(f.price),
      notional: Math.abs(n(f.virtualQuoteLotsDelta)),
      fee: n(f.fees),
      realizedPnl: n(f.realizedPnl),
      liquidity: String(f.liquidity ?? ""),
      type: String(f.tradeType ?? f.instructionType ?? ""),
      signature: String(f.signature ?? ""),
    };
  });
}

export function parseFunding(raw: { events?: Rec[] } | null): FundingRow[] {
  return (raw?.events ?? []).map((e) => ({
    at: ts(e.timestamp) ?? 0,
    symbol: String(e.symbol ?? ""),
    payment: n(e.fundingPayment),
    ratePct: n(e.fundingRatePercentage),
    size: Math.abs(n(e.positionSize)),
    side: String(e.positionSide ?? "").toLowerCase() === "short" ? "short" : "long",
  }));
}

export function parseTransfers(raw: { data?: Rec[] } | null): Transfer[] {
  return (raw?.data ?? []).map((t) => ({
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

export function parseOrders(raw: { data?: Rec[] } | null): OrderRow[] {
  return (raw?.data ?? []).map((o) => ({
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

export function parsePnl(raw: Rec[] | null): PnlPoint[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const pts = raw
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
    px<Rec[]>(`/v1/users/${enc(address)}/pnl?resolution=${r.resolution}&limit=${r.limit}`),
    px<{ totalDeposited?: number; totalWithdrawn?: number }>(`/v1/users/${enc(address)}/collateral-totals`),
  ]);
  return { pnl: parsePnl(pnl), totals: totals ? { deposited: n(totals.totalDeposited), withdrawn: n(totals.totalWithdrawn) } : null };
}

export async function getFills(address: string, limit = 100): Promise<Fill[] | null> {
  const raw = await px<{ data?: Rec[] }>(`/v1/trader/${enc(address)}/trades-history?limit=${limit}`);
  return raw ? parseFills(raw) : null;
}
export async function getFunding(address: string, limit = 100): Promise<FundingRow[] | null> {
  const raw = await px<{ events?: Rec[] }>(`/v1/trader/${enc(address)}/funding-history?limit=${limit}`);
  return raw ? parseFunding(raw) : null;
}
export async function getTransfers(address: string, limit = 100): Promise<Transfer[] | null> {
  const raw = await px<{ data?: Rec[] }>(`/v1/trader/${enc(address)}/collateral-history-v2?limit=${limit}`);
  return raw ? parseTransfers(raw) : null;
}
export async function getOrders(address: string, open: boolean, limit = 100): Promise<OrderRow[] | null> {
  const raw = await px<{ data?: Rec[] }>(`/v1/trader/${enc(address)}/order-history?limit=${limit}${open ? "&orderStatus=active" : ""}`);
  if (!raw) return null;
  const rows = parseOrders(raw);
  return open ? rows.filter((o) => o.status === "active" || o.status === "" || o.remaining > 0) : rows;
}

/** Volume over a window from the latest fills; `partial` when the window reaches past what was read. */
export function volumeSince(fills: Fill[], since: number, readAll: boolean): { usd: number; partial: boolean } {
  const inside = fills.filter((f) => f.at >= since);
  const oldest = fills.at(-1)?.at ?? 0;
  return { usd: inside.reduce((a, f) => a + f.notional, 0), partial: !readAll && oldest >= since && fills.length > 0 };
}
