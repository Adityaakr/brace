import { describe, expect, it } from "vitest";
import { floorTicket, hedgeTicket, shieldAmountFor, shieldTicket, stressMove, timeoutTicket, type TicketContext } from "./plays";

const RELEASE = Date.UTC(2026, 11, 4, 13, 30);

/** The brief's worked example: $10,000 SOL long at 20x, $500 margin, m = 2%. */
function ctx(over: Partial<TicketContext> = {}, pos: Partial<TicketContext["position"]> = {}): TicketContext {
  return {
    position: {
      id: "W:0:1:SOL",
      symbol: "SOL",
      side: "long",
      size: 100,
      markPrice: 100,
      notional: 10_000,
      collateral: 500,
      maintenanceRate: 0.02,
      otherMaintenanceMargin: 0,
      marginMode: "isolated",
      subaccountIndex: 1,
      ...pos,
    },
    market: { takerFee: 0.00035 },
    event: { id: "jobs-2026-12-04", releaseAt: RELEASE, short: "Jobs" },
    // The brief's v1 path (Gaussian diffusion), which these worked examples are written against.
    model: { annualVol: 0.7, jumpSd: 0.018, windowMinutes: 90, releaseOffsetMinutes: 30, tailDf: 0 },
    builderFeeBps: 0,
    solUsd: 150,
    ...over,
  };
}

describe("odds adapter (lib/odds)", () => {
  it("brief reference: SOL 20x long is 3.06% away, ~9.4% with the print, ~0.06% quiet", () => {
    const t = timeoutTicket(ctx(), { targetLeverage: 5 });
    expect(t.before.distance).toBeCloseTo(0.030612, 5);
    expect(Math.abs(t.before.withEvent - 0.094)).toBeLessThan(0.01);
    expect(Math.abs(t.before.quiet - 0.0006)).toBeLessThan(0.0005);
  });
});

describe("timeoutTicket", () => {
  it("brief: cut 20x → 5x and restore costs $5.25 in Phoenix taker fees", () => {
    const t = timeoutTicket(ctx(), { targetLeverage: 5 });
    expect(t.cost.exchangeFees).toBeCloseTo(5.25, 6);
    expect(t.cost.builderFees).toBe(0);
    expect(t.legs).toHaveLength(2);
    expect(t.legs[0].order).toEqual({ side: "sell", size: 75, reduceOnly: true });
    expect(t.legs[1].order).toEqual({ side: "buy", size: 75, reduceOnly: false });
    expect(t.executable).toBe(true);
  });

  it("liq odds in the window fall to about zero", () => {
    const t = timeoutTicket(ctx(), { targetLeverage: 5 });
    expect(t.before.withEvent).toBeGreaterThan(0.08);
    expect(t.after.withEvent).toBeLessThan(0.001);
    expect(t.after.distance).toBeGreaterThan(t.before.distance * 5);
  });

  it("worst case falls from the whole margin to a fraction of it", () => {
    const t = timeoutTicket(ctx(), { targetLeverage: 5 });
    expect(t.worstCaseWithout).toBe(500);
    expect(t.worstCase).toBeLessThan(200);
  });

  it("a builder code adds its fee on both legs", () => {
    const t = timeoutTicket(ctx({ builderFeeBps: 2 }), { targetLeverage: 5 });
    expect(t.cost.builderFees).toBeCloseTo(3, 6); // brief: $15,000 routed × 2 bp = $3.00
  });

  it("default triggers: cut 5 min before the print, restore at the window end", () => {
    const t = timeoutTicket(ctx(), { targetLeverage: 5 });
    expect(t.legs[0].trigger).toEqual({ kind: "clock", at: RELEASE - 5 * 60_000 });
    expect(t.legs[1].trigger).toEqual({ kind: "clock", at: RELEASE + 60 * 60_000 });
  });

  it("shorts buy to cut and sell to restore", () => {
    const t = timeoutTicket(ctx({}, { side: "short" }), { targetLeverage: 10 });
    expect(t.legs[0].order?.side).toBe("buy");
    expect(t.legs[1].order?.side).toBe("sell");
  });

  it("not executable when already below target", () => {
    const t = timeoutTicket(ctx(), { targetLeverage: 25 });
    expect(t.executable).toBe(false);
    expect(t.legs).toHaveLength(0);
  });

  it("prices impact from the live book and warns when the cap cannot fill", () => {
    const book = { mid: 100, bids: [[99.99, 10], [99.9, 20]] as [number, number][], asks: [[100.01, 100]] as [number, number][] };
    const t = timeoutTicket(ctx({ book }), { targetLeverage: 5, slippageBps: 20 });
    expect(t.cost.impact).toBeGreaterThan(0);
    expect(t.caveats[0]).toMatch(/fills only/);
  });

  it("cross: uses the account maintenance margin and labels the result", () => {
    const t = timeoutTicket(
      ctx({}, { marginMode: "cross", subaccountIndex: 0, collateral: 1_000, otherMaintenanceMargin: 200 }),
      { targetLeverage: 5 },
    );
    expect(t.caveats.some((c) => c.startsWith("Cross margin"))).toBe(true);
    expect(t.after.distance).toBeGreaterThan(t.before.distance);
  });
});

describe("shieldTicket", () => {
  it("moves cross collateral in with no trading fees and cuts the odds", () => {
    const t = shieldTicket(ctx({ crossFreeCollateral: 2_000 }), { amount: 500 });
    expect(t.cost.exchangeFees + t.cost.builderFees + t.cost.impact).toBe(0);
    expect(t.after.distance).toBeGreaterThan(t.before.distance);
    expect(t.after.withEvent).toBeLessThan(t.before.withEvent / 3);
    expect(t.legs.map((l) => l.kind)).toEqual(["shield", "unshield"]);
  });

  it("caps the amount at free collateral", () => {
    const t = shieldTicket(ctx({ crossFreeCollateral: 100 }), { amount: 500 });
    expect(t.legs[0].amount).toBe(100);
  });

  it("blocks cross positions and empty cross accounts", () => {
    expect(shieldTicket(ctx({ crossFreeCollateral: 100 }, { marginMode: "cross", subaccountIndex: 0 }), { amount: 50 }).executable).toBe(false);
    expect(shieldTicket(ctx({ crossFreeCollateral: 0 }), { amount: 50 }).blockedReason).toMatch(/No free USDC/);
  });

  it("shieldAmountFor inverts the distance formula", () => {
    const c = ctx();
    const add = shieldAmountFor(c, 0.08, 10_000);
    const t = shieldTicket(ctx({ crossFreeCollateral: 10_000 }), { amount: add });
    expect(t.after.distance).toBeCloseTo(0.08, 9);
  });
});

describe("cover tickets", () => {
  const quote = {
    venue: "Kalshi",
    marketId: "KXFEDDECISION-26DEC-H50",
    title: "Fed hikes > 25 bp",
    outcome: "a hike above 25 bp",
    contracts: 500,
    premium: 21.34,
    payout: 500,
    impliedProbability: 0.04,
    executable: false,
    blockedReason: "Quote only in your region.",
    expiresAt: null,
  };

  it("hedge keeps the perp odds and nets the payout off the worst case", () => {
    const t = hedgeTicket(ctx(), quote);
    expect(t.after).toEqual(t.before);
    expect(t.cost.premium).toBeCloseTo(21.34, 6);
    expect(t.worstCase).toBeLessThan(t.worstCaseWithout);
    expect(t.executable).toBe(false);
    expect(t.blockedReason).toBe("Quote only in your region.");
  });

  it("floor with no quote says so", () => {
    const t = floorTicket(ctx(), null);
    expect(t.executable).toBe(false);
    expect(t.blockedReason).toMatch(/No live quote/);
    expect(t.legs).toHaveLength(0);
  });
});

describe("stressMove", () => {
  it("is 3 sigma of diffusion plus jump over the window", () => {
    const s = stressMove({ annualVol: 0.7, jumpSd: 0.018, windowMinutes: 90, releaseOffsetMinutes: 30 });
    expect(s).toBeGreaterThan(0.05);
    expect(s).toBeLessThan(0.07);
  });
});
