import { describe, expect, it } from "vitest";
import { computeLiqOdds } from "@/lib/odds/engine";
import { liqDistance, liquidationPrice, marginStateOf } from "@/lib/odds/distance";
import { JOBS_TEST_EVENT } from "@/lib/odds/fixtures";
import type { RawMarket, RawTraderState } from "./api";
import { parseMarkets } from "./markets";
import { parseTraderState } from "./trader";
import marketsJson from "./__fixtures__/markets.json";
import isoJson from "./__fixtures__/state-FZws.json";
import crossJson from "./__fixtures__/state-J7cQ.json";
import emptyJson from "./__fixtures__/state-9Rru.json";

const markets = parseMarkets(marketsJson as unknown as RawMarket[]);

describe("markets", () => {
  it("parses tiers, maintenance factor and asset class", () => {
    const sol = markets.get("SOL")!;
    expect(sol.tiers[0]).toMatchObject({ maxLeverage: 25, initialMarginRate: 0.04 });
    expect(sol.tiers[0].maxSizeBase).toBeCloseTo(321646.84, 2);
    expect(sol.maintenanceFactor).toBe(0.5);
    expect(sol.assetClass).toBe("crypto");
    expect(markets.get("EURUSD")!.assetClass).toBe("fx");
    expect(markets.get("GOLD")!.assetClass).toBe("commodities");
  });
});

describe("trader state", () => {
  it("isolated SOL long: size, mark, collateral and Phoenix's liq price", () => {
    const a = parseTraderState(isoJson as unknown as RawTraderState, markets, { fetchedAt: 1 });
    expect(a.empty).toBe(false);
    expect(a.positions).toHaveLength(1);
    const p = a.positions[0];
    expect(p).toMatchObject({ symbol: "SOL", side: "long", marginMode: "isolated", subaccountIndex: 1 });
    expect(p.size).toBeCloseTo(1.97, 10);
    expect(p.markPrice).toBeCloseTo(64.8, 6);
    expect(p.collateral).toBeCloseTo(26.234583, 6);
    expect(p.maintenanceRate).toBeCloseTo(0.02, 10);
    expect(p.otherMaintenanceMargin).toBeCloseTo(0, 10);
    expect(p.phoenixLiquidationPrice).toBeCloseTo(52.53, 2);
    // Brace's distance reproduces Phoenix's estimate.
    const d = liqDistance(marginStateOf(p));
    expect(liquidationPrice(p.markPrice, p.side, d)).toBeCloseTo(52.53, 1);
    expect(a.cross?.equity ?? 0).toBe(0);
  });

  it("cross account with 14 positions matches every Phoenix liq price", () => {
    const a = parseTraderState(crossJson as unknown as RawTraderState, markets);
    expect(a.positions).toHaveLength(14);
    expect(a.cross?.equity).toBeCloseTo(16280.048817, 4);
    expect(a.cross?.maintenanceMargin).toBeCloseTo(4201.003695, 4);
    // Sorted by notional, largest first.
    expect(a.positions[0].notional).toBeGreaterThanOrEqual(a.positions[1].notional);
    let compared = 0;
    for (const p of a.positions) {
      expect(p.marginMode).toBe("cross");
      expect(p.otherMaintenanceMargin + p.maintenanceRate * p.notional).toBeCloseTo(4201.003695, 3);
      const d = liqDistance(marginStateOf(p));
      const ours = liquidationPrice(p.markPrice, p.side, d);
      if (p.phoenixLiquidationPrice === null) {
        // Phoenix reports -1 when equity covers any fall to zero.
        expect(p.side === "long" ? d >= 1 : true).toBe(true);
        continue;
      }
      expect(Math.abs(ours / p.phoenixLiquidationPrice - 1)).toBeLessThan(0.002);
      compared++;
    }
    expect(compared).toBeGreaterThanOrEqual(6);
  });

  it("cross positions get the cross label from the engine", () => {
    const a = parseTraderState(crossJson as unknown as RawTraderState, markets);
    const sol = a.positions.find((p) => p.symbol === "SOL")!;
    const odds = computeLiqOdds(sol, JOBS_TEST_EVENT);
    expect(odds.crossMarginLabel).toMatch(/SOL moving alone/);
    expect(odds.liquidationPrice).toBeCloseTo(103.68, 0);
  });

  it("a wallet with no trader account is empty, not an error", () => {
    const a = parseTraderState(emptyJson as unknown as RawTraderState, markets);
    expect(a.empty).toBe(true);
    expect(a.positions).toEqual([]);
    expect(a.cross).toBeNull();
  });

  it("a position in a market the caller has no spec for still has its real size, mark and PnL", () => {
    const known = parseTraderState(crossJson as unknown as RawTraderState, markets, { fetchedAt: 1 });
    const blind = parseTraderState(crossJson as unknown as RawTraderState, new Map(), { fetchedAt: 1 });
    expect(blind.positions).toHaveLength(known.positions.length);
    for (const k of known.positions) {
      const b = blind.positions.find((x) => x.id === k.id)!;
      // Sized from Phoenix's entry notional instead of lots read at 0 decimals (which made PnL off by orders of magnitude).
      expect(b.size / k.size).toBeCloseTo(1, 3);
      expect(b.markPrice / k.markPrice).toBeCloseTo(1, 3);
      // PnL here is value minus Phoenix's cost basis, which the tick-rounded entry price only approximates: within 0.1% of notional.
      expect(Math.abs(b.unrealizedPnl - k.unrealizedPnl)).toBeLessThan(k.notional * 1e-3);
    }
    // No quote lots from Phoenix: the raw lots, as before, rather than dropping the position.
    const raw = structuredClone(crossJson) as unknown as RawTraderState;
    for (const sub of raw.snapshot.subaccounts) for (const r of sub.positions ?? []) delete r.virtualQuotePositionLots;
    expect(parseTraderState(raw, new Map(), { fetchedAt: 1 }).positions).toHaveLength(known.positions.length);
  });

  it("rebuilds margin when Phoenix returns marginError", () => {
    const raw = structuredClone(isoJson) as unknown as RawTraderState;
    const sub = raw.snapshot.subaccounts[1];
    sub.margin = null;
    sub.marginError = "margin_unavailable";
    const a = parseTraderState(raw, markets, { marks: { SOL: 64.8 } });
    expect(a.degraded).toEqual([1]);
    const p = a.positions[0];
    expect(p.markPrice).toBe(64.8);
    // 25.446583 cash + 1.97 * (64.8 - 64.4) uPnL
    expect(p.collateral).toBeCloseTo(25.446583 + 0.788, 6);
    expect(p.maintenanceRate).toBeCloseTo(0.02, 10);
  });
});
