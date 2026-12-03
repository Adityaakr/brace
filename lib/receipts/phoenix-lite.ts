/**
 * Minimal Phoenix trader-state reader for the snapshot cron.
 *
 * The snapshot reads every active trader on the exchange (~120 wallets), so
 * it uses the leanest possible path: one `/v1/markets/stats/latest` call for
 * every mark price, then one `/v1/trader/state/{authority}` call per wallet,
 * normalised into the shared `Account` shape. Liquidation prices are
 * Phoenix's own (`margin.positions[sym].liquidationPrice`).
 *
 * The interactive wallet page uses lib/phoenix; the cron prefers it too when
 * available (see deps.ts). This reader is the cron's dependency-free path.
 */
import type { Account, Address, Position } from "@/lib/types";

import { fetchJson, type IoStats } from "./io";
import { PHOENIX_API } from "./realized";

interface Num {
  value: number;
  decimals: number;
  ui: string;
}

interface RawPosition {
  symbol: string;
  basePositionLots: string;
  entryPriceUsd: string;
}

interface RawSubaccount {
  subaccountIndex: number;
  margin?: {
    effectiveCollateral?: Num;
    unrealizedPnl?: Num;
    maintenanceMargin?: Num;
    initialMargin?: Num;
    riskTier?: string;
    positions?: Record<string, { positionValue?: Num; positionInitialMargin?: Num; liquidationPrice?: Num }>;
  };
  positions?: RawPosition[];
}

export interface RawTraderState {
  authority: string;
  traderPdaIndex?: number;
  slot?: number;
  snapshot?: { subaccounts?: RawSubaccount[] };
}

export const MAINTENANCE_FACTOR = 0.5;

const ui = (n: Num | undefined): number => {
  if (!n) return 0;
  const x = Number(n.ui);
  return Number.isFinite(x) ? x : n.value / 10 ** n.decimals;
};

export async function fetchMarks(opts: { stats?: IoStats; fetchImpl?: typeof fetch } = {}): Promise<Map<string, number>> {
  const res = await fetchJson<{ markets?: Array<{ symbol: string; mark_price: number }> }>(
    `${PHOENIX_API}/v1/markets/stats/latest`,
    { stats: opts.stats, fetchImpl: opts.fetchImpl, init: { cache: "no-store" } },
  );
  const m = new Map<string, number>();
  for (const x of res.markets ?? []) if (x.mark_price > 0) m.set(x.symbol, x.mark_price);
  return m;
}

/** Normalise one trader-state payload. Pure. */
export function normaliseTraderState(raw: RawTraderState, marks: ReadonlyMap<string, number>, now: number): Account {
  const subs = raw.snapshot?.subaccounts ?? [];
  const positions: Position[] = [];
  let totalEquity = 0;
  let cross: Account["cross"] = null;
  for (const sub of subs) {
    const equity = ui(sub.margin?.effectiveCollateral);
    totalEquity += equity;
    const isCross = sub.subaccountIndex === 0;
    if (isCross) {
      cross = {
        equity,
        maintenanceMargin: ui(sub.margin?.maintenanceMargin),
        initialMargin: ui(sub.margin?.initialMargin),
        riskTier: sub.margin?.riskTier ?? "unknown",
      };
    }
    for (const p of sub.positions ?? []) {
      const lots = Number(p.basePositionLots);
      if (!Number.isFinite(lots) || lots === 0) continue;
      const m = sub.margin?.positions?.[p.symbol];
      const notional = Math.abs(ui(m?.positionValue));
      const mark = marks.get(p.symbol) ?? 0;
      if (!(notional > 0) || !(mark > 0)) continue;
      const liq = ui(m?.liquidationPrice);
      // Per-position maintenanceMargin also counts resting limit orders, so
      // derive the position's own rate: IM of the position x maintenance
      // factor (50% on every Phoenix market).
      const mm = ui(m?.positionInitialMargin) * MAINTENANCE_FACTOR;
      positions.push({
        id: `${raw.authority}:${raw.traderPdaIndex ?? 0}:${sub.subaccountIndex}:${p.symbol}`,
        symbol: p.symbol,
        side: lots > 0 ? "long" : "short",
        size: notional / mark,
        entryPrice: Number(p.entryPriceUsd) || mark,
        markPrice: mark,
        notional,
        marginMode: isCross ? "cross" : "isolated",
        subaccountIndex: sub.subaccountIndex,
        collateral: equity,
        unrealizedPnl: isCross ? 0 : ui(sub.margin?.unrealizedPnl),
        maintenanceRate: notional > 0 ? mm / notional : 0,
        phoenixLiquidationPrice: liq > 0 ? liq : null,
        leverage: equity > 0 ? notional / equity : Infinity,
        otherMaintenanceMargin: 0,
      });
    }
  }
  // Cross positions share one collateral pool: each one's liquidation also
  // depends on the maintenance margin of the others.
  const crossMm = positions.filter((p) => p.marginMode === "cross").reduce((s, p) => s + p.maintenanceRate * p.notional, 0);
  for (const p of positions) {
    if (p.marginMode === "cross") p.otherMaintenanceMargin = Math.max(0, crossMm - p.maintenanceRate * p.notional);
  }
  return {
    authority: raw.authority,
    slot: raw.slot ?? 0,
    fetchedAt: now,
    positions,
    cross,
    totalEquity,
    empty: subs.length === 0,
  };
}

export async function fetchAccountLite(
  authority: Address,
  marks: ReadonlyMap<string, number>,
  opts: { stats?: IoStats; fetchImpl?: typeof fetch; now?: number } = {},
): Promise<Account> {
  const raw = await fetchJson<RawTraderState>(`${PHOENIX_API}/v1/trader/state/${encodeURIComponent(authority)}`, {
    stats: opts.stats,
    fetchImpl: opts.fetchImpl,
    init: { cache: "no-store" },
  });
  return normaliseTraderState(raw, marks, opts.now ?? Date.now());
}
