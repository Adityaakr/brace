/**
 * A fixed three-position book for unit tests: a real `Account` that runs
 * through the real odds engine. The SOL 20x long is the spec's acceptance
 * case: 3.06% away, ~9.4% vs ~0.06% through the jobs report. Test-only; no
 * page renders it.
 */
import { MACRO_EVENTS } from "@/lib/events";
import type { Account, Position as LibPosition } from "@/lib/types";
import { buildWalletView } from "../adapt";

const FIXTURE_ADDRESS = "fixture";

function pos(p: Omit<LibPosition, "id" | "subaccountIndex" | "otherMaintenanceMargin" | "phoenixLiquidationPrice" | "leverage" | "notional"> & { subaccountIndex: number }): LibPosition {
  const notional = p.size * p.markPrice;
  return {
    ...p,
    id: `fixture:0:${p.subaccountIndex}:${p.symbol}`,
    notional,
    otherMaintenanceMargin: 0,
    phoenixLiquidationPrice: null,
    leverage: notional / p.collateral,
  };
}

/** Three isolated positions sized to round notionals at the marks shown. */
export const FIXTURE_ACCOUNT: Account = {
  authority: FIXTURE_ADDRESS,
  slot: 0,
  fetchedAt: Date.UTC(2026, 11, 3, 14, 0),
  empty: false,
  cross: null,
  totalEquity: 2100,
  positions: [
    pos({ symbol: "SOL", side: "long", size: 10000 / 65.43, entryPrice: 64.9, markPrice: 65.43, marginMode: "isolated", subaccountIndex: 1, collateral: 500, unrealizedPnl: 81, maintenanceRate: 0.02 }),
    pos({ symbol: "ETH", side: "long", size: 6000 / 2950, entryPrice: 2968.4, markPrice: 2950, marginMode: "isolated", subaccountIndex: 2, collateral: 400, unrealizedPnl: -37.42, maintenanceRate: 0.02 }),
    pos({ symbol: "BTC", side: "short", size: 12000 / 86420, entryPrice: 86910, markPrice: 86420, marginMode: "isolated", subaccountIndex: 3, collateral: 1200, unrealizedPnl: 68.04, maintenanceRate: 0.01 }),
  ],
};

/** Pinned to the jobs/Fed/CPI week of Dec 4–10, 2026. */
const FIXTURE_EVENTS = MACRO_EVENTS.filter((d) => d.releaseAt >= Date.UTC(2026, 11, 1) && d.releaseAt < Date.UTC(2026, 11, 15));

export function fixtureView() {
  return buildWalletView(FIXTURE_ACCOUNT, FIXTURE_EVENTS, { label: "Fixture", source: "phoenix" });
}
