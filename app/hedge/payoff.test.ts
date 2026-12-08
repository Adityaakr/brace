import { describe, expect, it } from "vitest";
import { floorTicket, hedgeTicket, shieldTicket, stressMove, timeoutTicket, type CoverQuote, type TicketContext } from "@/lib/trade/plays";
import { keptFraction } from "../_components/trade/neutralize";
import { coverPays, curves, legAfter, payoff, perpPnl, scenarioRows, windowSigma } from "./payoff";

const RELEASE = Date.UTC(2026, 11, 4, 13, 30);

/** The brief's worked example: $10,000 SOL long at 20x, $500 margin, m = 2% (as in lib/trade/plays.test.ts). */
function ctx(pos: Partial<TicketContext["position"]> = {}, over: Partial<TicketContext> = {}): TicketContext {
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
    event: { id: "fed-2026-12-09", releaseAt: RELEASE, short: "Fed" },
    model: { annualVol: 0.7, jumpSd: 0.018, windowMinutes: 90, releaseOffsetMinutes: 30, tailDf: 0 },
    builderFeeBps: 0,
    solUsd: 150,
    crossFreeCollateral: 1_000,
    ...over,
  };
}

const quote = (over: Partial<CoverQuote> = {}): CoverQuote => ({
  venue: "World",
  marketId: "WXFEDTARGET-26DEC-50",
  title: "",
  outcome: "the Fed's decision is “50+ bps increase”",
  contracts: 500,
  premium: 20,
  payout: 500,
  impliedProbability: 0.04,
  executable: true,
  blockedReason: null,
  expiresAt: null,
  ...over,
});

describe("perpPnl", () => {
  it("marks the notional to the move, and takes the whole collateral at the liquidation distance", () => {
    const leg = { side: "long" as const, notional: 10_000, collateral: 500, distance: 0.0306 };
    expect(perpPnl(leg, 0.01)).toBeCloseTo(100, 9);
    expect(perpPnl(leg, -0.01)).toBeCloseTo(-100, 9);
    expect(perpPnl(leg, -0.0306)).toBe(-500);
    expect(perpPnl(leg, -0.2)).toBe(-500);
    const short = { ...leg, side: "short" as const };
    expect(perpPnl(short, -0.01)).toBeCloseTo(100, 9);
    expect(perpPnl(short, 0.05)).toBe(-500);
    // Flat: nothing at stake.
    expect(perpPnl({ ...leg, notional: 0 }, -0.5)).toBe(0);
  });
});

describe("payoff: Timeout", () => {
  const c = ctx();
  const t = timeoutTicket(c, { targetLeverage: 5 });
  const kept = keptFraction(t, 20, 5);
  const p = payoff({ ticket: t, side: "long", notional: 10_000, collateral: 500, kept, quote: null });

  it("holds a quarter of the size through the window and pays the ticket's cost", () => {
    expect(kept).toBeCloseTo(0.25, 9);
    expect(p.priced).toBe(true);
    // No move: the cost of the play is the whole difference.
    expect(p.with(0)).toBeCloseTo(-t.cost.total, 9);
    // A 1% rise: a quarter of the upside, less the cost.
    expect(p.with(0.01)).toBeCloseTo(0.25 * 10_000 * 0.01 - t.cost.total, 6);
  });

  it("survives the 3σ move that liquidates the position held as it is", () => {
    const s = stressMove(c.model);
    expect(p.hold(-s)).toBe(-500);
    expect(p.with(-s)).toBeGreaterThan(-500);
    // The engine's worst case through the window agrees with the payoff at the stress move.
    expect(-p.with(-s)).toBeCloseTo(t.worstCase, 6);
    expect(-p.hold(-s)).toBeCloseTo(t.worstCaseWithout, 6);
  });

  it("goes flat at 0x: no exposure through the window, only the cost of the round trip", () => {
    const flat = timeoutTicket(c, { targetLeverage: 0 });
    expect(flat.executable).toBe(true);
    expect(flat.legs[0].order).toEqual({ side: "sell", size: 100, reduceOnly: true });
    expect(flat.legs[1].order).toEqual({ side: "buy", size: 100, reduceOnly: false });
    expect(Number.isFinite(flat.cost.total)).toBe(true);
    expect(flat.after.withEvent).toBe(0);
    const pf = payoff({ ticket: flat, side: "long", notional: 10_000, collateral: 500, kept: keptFraction(flat, 20, 0), quote: null });
    for (const m of [-0.2, -0.03, 0, 0.03, 0.2]) expect(pf.with(m)).toBeCloseTo(-flat.cost.total, 9);
    expect(-pf.with(-stressMove(c.model))).toBeCloseTo(flat.worstCase, 6);
  });

  it("compares nothing when the cut cannot run", () => {
    const none = timeoutTicket(c, { targetLeverage: 25 });
    const pn = payoff({ ticket: none, side: "long", notional: 10_000, collateral: 500, kept: 1, quote: null });
    expect(pn.priced).toBe(false);
    expect(curves(pn, c.model, { before: legAfter(none, "long", 10_000, 500, 1), after: legAfter(none, "long", 10_000, 500, 1) }).curves.map((x) => x.key)).toEqual(["hold"]);
  });
});

describe("payoff: Shield", () => {
  it("keeps the full size with more margin: same upside, a further liquidation, network fee only", () => {
    const c = ctx();
    const t = shieldTicket(c, { amount: 500 });
    const leg = legAfter(t, "long", 10_000, 500, 1);
    expect(leg.notional).toBe(10_000);
    expect(leg.collateral).toBeCloseTo(1_000, 6);
    expect(leg.distance).toBeGreaterThan(t.before.distance);
    const p = payoff({ ticket: t, side: "long", notional: 10_000, collateral: 500, kept: 1, quote: null });
    expect(p.with(0.02)).toBeCloseTo(200 - t.cost.total, 6);
    // Past the new liquidation price the added margin is lost too.
    expect(p.with(-0.5)).toBeCloseTo(-1_000 - t.cost.total, 6);
    expect(-p.with(-stressMove(c.model))).toBeCloseTo(t.worstCase, 6);
  });
});

describe("payoff: Hedge and Floor", () => {
  it("Hedge pays on the decision, whatever the price does", () => {
    const c = ctx();
    const q = quote();
    const t = hedgeTicket(c, q);
    const p = payoff({ ticket: t, side: "long", notional: 10_000, collateral: 500, kept: 1, quote: q });
    expect(p.outcomeDriven).toBe(true);
    const s = stressMove(c.model);
    expect(p.with(-s, true)).toBeCloseTo(-500 + 500 - t.cost.total, 6);
    expect(p.with(-s, false)).toBeCloseTo(-500 - t.cost.total, 6);
    expect(p.with(0.01, true)).toBeCloseTo(100 + 500 - t.cost.total, 6);
    // The engine's worst case assumes the bracket lands with the stress move.
    expect(-p.with(-s, true)).toBeCloseTo(t.worstCase, 6);
    const rows = scenarioRows(p, "long", c.model);
    expect(rows.map((r) => r.key)).toEqual(["big-against", "against", "flat", "for", "big-for"]);
    expect(rows[0].withHit).not.toBeNull();
    expect(rows[2].with).toBeCloseTo(-t.cost.total, 9);
  });

  it("Floor pays when the hour closes against the position: below the open for a long, at or above it for a short", () => {
    expect(coverPays("floor", "long", -0.001)).toBe(true);
    expect(coverPays("floor", "long", 0)).toBe(false);
    expect(coverPays("floor", "short", 0)).toBe(true);
    expect(coverPays("floor", "short", -0.001)).toBe(false);
    expect(coverPays("hedge", "long", -0.5)).toBeNull();
    const c = ctx();
    const q = quote({ payout: 500, premium: 240 });
    const t = floorTicket(c, q);
    const p = payoff({ ticket: t, side: "long", notional: 10_000, collateral: 500, kept: 1, quote: q });
    expect(p.outcomeDriven).toBe(false);
    expect(p.with(-0.01)).toBeCloseTo(-100 + 500 - t.cost.total, 6);
    expect(p.with(0.01)).toBeCloseTo(100 - t.cost.total, 6);
  });

  it("the Floor's No move row spends the premium on either side, though World pays Up on an exact tie", () => {
    const q = quote({ payout: 500, premium: 240 });
    for (const side of ["long", "short"] as const) {
      const c = ctx({ side });
      const t = floorTicket(c, q);
      const p = payoff({ ticket: t, side, notional: 10_000, collateral: 500, kept: 1, quote: q });
      const rows = scenarioRows(p, side, c.model);
      expect(rows[2].key).toBe("flat");
      expect(rows[2].move).toBe(0);
      expect(rows[2].with).toBeCloseTo(-t.cost.total, 9);
      // The rows either side still pay where the contract does.
      expect(rows[1].with).toBeGreaterThan(rows[1].hold);
      expect(rows[3].with).toBeLessThan(rows[3].hold);
    }
  });

  it("without a quote there is only the position held as it is", () => {
    const c = ctx();
    const t = hedgeTicket(c, null);
    const p = payoff({ ticket: t, side: "long", notional: 10_000, collateral: 500, kept: 1, quote: null });
    expect(p.priced).toBe(false);
    expect(p.with(-0.01)).toBe(p.hold(-0.01));
    const rows = scenarioRows(p, "long", c.model);
    expect(rows.every((r) => r.with === r.hold && r.withHit === null)).toBe(true);
  });
});

describe("scenarios and curves", () => {
  it("orders scenarios from the position's own side", () => {
    const c = ctx({ side: "short" });
    const t = timeoutTicket(c, { targetLeverage: 5 });
    const p = payoff({ ticket: t, side: "short", notional: 10_000, collateral: 500, kept: keptFraction(t, 20, 5), quote: null });
    const rows = scenarioRows(p, "short", c.model);
    const sd = windowSigma(c.model);
    expect(rows[0].move).toBeCloseTo(3 * sd, 12);
    expect(rows[4].move).toBeCloseTo(-3 * sd, 12);
    expect(rows[3].hold).toBeGreaterThan(0);
  });

  it("puts exact points either side of each liquidation cliff, sorted, inside ±4σ", () => {
    const c = ctx();
    const t = timeoutTicket(c, { targetLeverage: 5 });
    const kept = keptFraction(t, 20, 5);
    const p = payoff({ ticket: t, side: "long", notional: 10_000, collateral: 500, kept, quote: null });
    const before = { side: "long" as const, notional: 10_000, collateral: 500, distance: t.before.distance };
    const { span, curves: cs } = curves(p, c.model, { before, after: legAfter(t, "long", 10_000, 500, kept) });
    expect(span).toBeCloseTo(4 * windowSigma(c.model), 12);
    expect(cs.map((x) => x.key)).toEqual(["hold", "with"]);
    const xs = cs[0].points.map(([m]) => m);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    const cliff = -t.before.distance;
    const left = cs[0].points.filter(([m]) => m < cliff).at(-1)!;
    const right = cs[0].points.find(([m]) => m > cliff)!;
    expect(right[0] - left[0]).toBeLessThan(span / 1e3);
    expect(left[1]).toBe(-500);
    expect(right[1]).toBeGreaterThan(-500);
  });
});
