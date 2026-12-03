import type { EventDef, Position } from "@/lib/types";

/** The brief's acceptance case: SOL long, C/N = 1/20, m = 2%, $10k notional at $100. */
export function solLong20x(overrides: Partial<Position> = {}): Position {
  return {
    id: "test:0:1:SOL",
    symbol: "SOL",
    side: "long",
    size: 100,
    entryPrice: 100,
    markPrice: 100,
    notional: 10_000,
    marginMode: "isolated",
    subaccountIndex: 1,
    collateral: 500,
    unrealizedPnl: 0,
    maintenanceRate: 0.02,
    otherMaintenanceMargin: 0,
    phoenixLiquidationPrice: null,
    leverage: 20,
    ...overrides,
  };
}

export const JOBS_TEST_EVENT: EventDef = {
  id: "jobs-2026-12-04",
  kind: "jobs",
  title: "US jobs report (November)",
  short: "Jobs",
  releaseAt: Date.UTC(2026, 11, 4, 13, 30),
  sourceZone: "America/New_York",
  source: { name: "BLS", url: "https://www.bls.gov/schedule/news_release/empsit.htm" },
  moves: ["crypto", "equities", "commodities", "fx"],
};
