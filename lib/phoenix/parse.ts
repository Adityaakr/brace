/**
 * Phoenix trader state -> Brace Account/Position, with no I/O: the pure half
 * of ./trader. Browser code (the terminal and the portfolio's live account)
 * imports this module alone, so it ships without the market loader, the
 * fetch/retry layer or the bundled markets snapshot.
 */
import type { Account, Address, MarginMode, Position } from "@/lib/types";
import { maintenanceRateFor } from "@/lib/odds/distance";
import { num, type RawTraderState } from "./api";
import type { MarketInfo } from "./markets";

export interface ParseOptions {
  fetchedAt?: number;
  /** Mark prices for symbols whose subaccount has no Phoenix margin block. */
  marks?: Record<string, number>;
}

function lotsToBase(lots: string, decimals: number): number {
  const n = Number(lots);
  return Number.isFinite(n) ? n / 10 ** decimals : 0;
}

/** Phoenix quotes in USDC micro-units: a position's virtual quote lots are its entry notional × 1e6 (checked on 55 live positions in 55 markets, within 0.02%). */
const QUOTE_LOTS_PER_USD = 1e6;

/**
 * A position's signed size in base units. With the market's spec, from its
 * lots. Without one (a market the caller has not loaded yet), from Phoenix's
 * own entry notional and entry price, so the size, mark and PnL are right
 * before the spec arrives; the raw lots only when Phoenix sent neither.
 */
function baseSize(row: { basePositionLots: string; entryPriceUsd: string; virtualQuotePositionLots?: string }, market: MarketInfo | undefined): number {
  if (market) return lotsToBase(row.basePositionLots, market.baseLotsDecimals);
  const sign = Math.sign(Number(row.basePositionLots));
  const quote = Math.abs(Number(row.virtualQuotePositionLots)) / QUOTE_LOTS_PER_USD;
  const entry = Number(row.entryPriceUsd);
  const size = quote / entry;
  return Number.isFinite(size) && size > 0 ? sign * size : lotsToBase(row.basePositionLots, 0);
}

/** Normalise one trader-state snapshot. Pure; safe to call on fixtures. */
export function parseTraderState(raw: RawTraderState, markets: Map<string, MarketInfo>, opts: ParseOptions = {}): Account {
  const authority = raw.authority as Address;
  const fetchedAt = opts.fetchedAt ?? Date.now();
  const positions: Position[] = [];
  const degraded: number[] = [];
  let cross: Account["cross"] = null;
  let totalEquity = 0;
  const subs = raw.snapshot?.subaccounts ?? [];

  for (const sub of subs) {
    const mode: MarginMode = sub.subaccountIndex === 0 ? "cross" : "isolated";
    const rows = (sub.positions ?? []).filter((r) => Number(r.basePositionLots) !== 0);
    const margin = sub.margin ?? null;
    let equity: number;
    let totalMM: number;
    const perPos: { row: (typeof rows)[number]; market: MarketInfo | undefined; size: number; mark: number; mm: number; liq: number | null }[] = [];

    if (margin) {
      equity = num(margin.effectiveCollateral);
      totalMM = num(margin.maintenanceMargin);
      for (const row of rows) {
        const market = markets.get(row.symbol);
        const pm = margin.positions?.[row.symbol];
        const size = Math.abs(baseSize(row, market));
        const value = Math.abs(num(pm?.positionValue));
        const mark = size > 0 && value > 0 ? value / size : Number(row.entryPriceUsd);
        const liqRaw = pm ? num(pm.liquidationPrice) : -1;
        perPos.push({ row, market, size, mark, mm: num(pm?.maintenanceMargin), liq: liqRaw > 0 ? liqRaw : null });
      }
    } else {
      // Phoenix could not compute margin (marginError): rebuild it from
      // collateral, marks and tiers so the wallet still prices.
      if (rows.length) degraded.push(sub.subaccountIndex);
      const cash = Number(sub.collateral) / 1e6;
      equity = Number.isFinite(cash) ? cash : 0;
      totalMM = 0;
      for (const row of rows) {
        const market = markets.get(row.symbol);
        const signed = baseSize(row, market);
        const size = Math.abs(signed);
        const entry = Number(row.entryPriceUsd);
        const mark = opts.marks?.[row.symbol] ?? entry;
        equity += signed * (mark - entry);
        const m = market ? maintenanceRateFor(market, size) : 0.02;
        const mm = m * size * mark;
        totalMM += mm;
        perPos.push({ row, market, size, mark, mm, liq: null });
      }
    }

    totalEquity += equity;
    if (mode === "cross" && (rows.length > 0 || equity > 0)) {
      cross = {
        equity,
        maintenanceMargin: totalMM,
        initialMargin: margin ? num(margin.initialMargin) : 0,
        riskTier: margin?.riskTier ?? "unknown",
        withdrawable: margin?.withdrawableQuoteCollateral ? num(margin.withdrawableQuoteCollateral) : null,
      };
    }

    for (const p of perPos) {
      const notional = p.size * p.mark;
      if (!(notional > 0)) continue;
      const side = Number(p.row.basePositionLots) > 0 ? "long" : "short";
      const entry = Number(p.row.entryPriceUsd);
      positions.push({
        id: `${authority}:${raw.traderPdaIndex ?? 0}:${sub.subaccountIndex}:${p.row.symbol}`,
        symbol: p.row.symbol,
        side,
        size: p.size,
        entryPrice: entry,
        markPrice: p.mark,
        notional,
        marginMode: mode,
        subaccountIndex: sub.subaccountIndex,
        collateral: equity,
        unrealizedPnl: (side === "long" ? 1 : -1) * p.size * (p.mark - entry),
        maintenanceRate: p.mm / notional,
        otherMaintenanceMargin: Math.max(0, totalMM - p.mm),
        phoenixLiquidationPrice: p.liq,
        leverage: equity > 0 ? notional / equity : Infinity,
      });
    }
  }

  positions.sort((a, b) => b.notional - a.notional);
  return {
    authority,
    slot: raw.slot ?? 0,
    fetchedAt,
    positions,
    cross,
    totalEquity,
    empty: subs.length === 0,
    ...(degraded.length ? { degraded } : {}),
  };
}

/** A trader-state body for this owner: a changed, truncated or someone else's answer is a failed read, never an empty account. Pure. */
export function isTraderState(body: unknown, authority: string): body is RawTraderState {
  if (!body || typeof body !== "object") return false;
  const b = body as { authority?: unknown; snapshot?: { subaccounts?: unknown } };
  return b.authority === authority && !!b.snapshot && typeof b.snapshot === "object" && (b.snapshot.subaccounts === undefined || Array.isArray(b.snapshot.subaccounts));
}
