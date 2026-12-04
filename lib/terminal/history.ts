/**
 * The trader's history straight from Phoenix (CORS-open, cursor-paged):
 * fills, funding payments, orders and collateral moves, parsed into flat rows.
 */
import { PHOENIX_API } from "./market";

export type HistoryKind = "trades" | "funding" | "orders" | "collateral";

export interface FillRow {
  key: string;
  at: number;
  symbol: string;
  subaccountIndex: number;
  side: "buy" | "sell";
  size: number;
  price: number;
  fee: number;
  realizedPnl: number;
  liquidity: string;
  type: string;
  signature: string;
}

export interface FundingRow {
  key: string;
  at: number;
  symbol: string;
  side: "long" | "short";
  size: number;
  /** Percent per interval as Phoenix reports it. */
  ratePct: number;
  payment: number;
}

export interface OrderRow {
  key: string;
  at: number;
  symbol: string;
  side: "buy" | "sell";
  type: string;
  price: number | null;
  size: number | null;
  filled: number | null;
  status: string;
  signature: string;
}

export interface CollateralRow {
  key: string;
  at: number;
  kind: string;
  amount: number;
  subaccountIndex: number;
  signature: string;
}

export type HistoryRow<K extends HistoryKind> = K extends "trades" ? FillRow : K extends "funding" ? FundingRow : K extends "orders" ? OrderRow : CollateralRow;

export interface HistoryPage<K extends HistoryKind> {
  rows: HistoryRow<K>[];
  next: string | null;
}

const PATH: Record<HistoryKind, string> = {
  trades: "trades-history",
  funding: "funding-history",
  orders: "order-history",
  collateral: "collateral-history-v2",
};

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const nn = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const at = (v: unknown): number => {
  const t = typeof v === "number" ? (v > 1e12 ? v : v * 1000) : Date.parse(String(v));
  return Number.isFinite(t) ? t : 0;
};

export function parseFills(raw: unknown): FillRow[] {
  const rows = (raw as { data?: Record<string, unknown>[] })?.data ?? [];
  return rows.map((r, i) => {
    const delta = n(r.baseLotsDelta);
    return {
      key: `${String(r.fillId ?? r.signature)}:${i}`,
      at: at(r.timestamp),
      symbol: String(r.marketSymbol ?? ""),
      subaccountIndex: n(r.subaccountIndex),
      side: delta >= 0 ? "buy" : "sell",
      size: Math.abs(delta),
      price: n(r.price),
      fee: n(r.fees),
      realizedPnl: n(r.realizedPnl),
      liquidity: String(r.liquidity ?? ""),
      type: String(r.tradeType ?? r.instructionType ?? ""),
      signature: String(r.signature ?? ""),
    };
  });
}

export function parseFunding(raw: unknown): FundingRow[] {
  const rows = (raw as { events?: Record<string, unknown>[]; data?: Record<string, unknown>[] })?.events ?? (raw as { data?: Record<string, unknown>[] })?.data ?? [];
  return rows.map((r, i) => ({
    key: `${String(r.timestamp)}:${String(r.symbol)}:${String(r.subaccountIndex)}:${i}`,
    at: at(r.timestamp),
    symbol: String(r.symbol ?? ""),
    side: String(r.positionSide ?? "").toLowerCase() === "short" ? "short" : "long",
    size: Math.abs(n(r.positionSize)),
    ratePct: n(r.fundingRatePercentage),
    payment: n(r.fundingPayment),
  }));
}

export function parseOrders(raw: unknown): OrderRow[] {
  const rows = (raw as { data?: Record<string, unknown>[] })?.data ?? [];
  return rows.map((r, i) => {
    const side = String(r.side ?? "").toLowerCase();
    return {
      key: `${String(r.orderSequenceNumber ?? r.signature ?? "")}:${i}`,
      at: at(r.timestamp ?? r.placedAt ?? r.updatedAt),
      symbol: String(r.marketSymbol ?? r.symbol ?? ""),
      side: side === "bid" || side === "buy" ? "buy" : "sell",
      type: String(r.orderType ?? r.type ?? "limit"),
      price: nn(r.priceUsd ?? r.price),
      size: nn(r.initialSizeUnits ?? r.sizeUnits ?? r.size ?? r.initialSize),
      filled: nn(r.filledSizeUnits ?? r.filledSize ?? r.filled),
      status: String(r.status ?? r.state ?? ""),
      signature: String(r.signature ?? ""),
    };
  });
}

export function parseCollateral(raw: unknown): CollateralRow[] {
  const rows = (raw as { data?: Record<string, unknown>[] })?.data ?? [];
  return rows.map((r, i) => ({
    key: `${String(r.signature)}:${String(r.eventIndex)}:${i}`,
    at: at(r.timestamp),
    kind: String(r.category ?? ""),
    amount: n(r.valueUsd ?? n(r.amount) / 1e6),
    subaccountIndex: n(r.traderSubaccountIndex),
    signature: String(r.signature ?? ""),
  }));
}

const PARSE = { trades: parseFills, funding: parseFunding, orders: parseOrders, collateral: parseCollateral } as const;

/**
 * One page, newest first. Phoenix's order history scans by time window and
 * can return empty pages with more behind them; walk up to `maxEmpty` of
 * those before giving up so the tab never shows a false "no orders".
 */
export async function fetchHistory<K extends HistoryKind>(kind: K, authority: string, cursor: string | null = null, limit = 100, maxEmpty = 4, fetchImpl: typeof fetch = fetch): Promise<HistoryPage<K>> {
  let cur = cursor;
  for (let i = 0; i <= maxEmpty; i++) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (cur) q.set("cursor", cur);
    const r = await fetchImpl(`${PHOENIX_API}/v1/trader/${authority}/${PATH[kind]}?${q}`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status === 429 ? "Phoenix is rate limiting; try again in a moment." : `Phoenix answered ${r.status}.`);
    const j = (await r.json()) as { nextCursor?: string | null; hasMore?: boolean };
    const rows = PARSE[kind](j) as HistoryRow<K>[];
    const next = j.hasMore && j.nextCursor ? j.nextCursor : null;
    if (rows.length || !next) return { rows, next };
    cur = next;
  }
  return { rows: [], next: cur };
}
