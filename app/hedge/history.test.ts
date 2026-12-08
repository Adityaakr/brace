import { describe, expect, it } from "vitest";
import type { ReleaseHistory, WindowMove } from "@/lib/hedge/moves";
import { floorTicket, hedgeTicket, shieldTicket, timeoutTicket, type CoverQuote, type TicketContext } from "@/lib/trade/plays";
import { keptFraction } from "../_components/trade/neutralize";
import { rankActions } from "./actions";
import { adverse, breakEvenMove, eventRisk, maxDrawdown, niceTop, replay, windowPnl } from "./history";
import { legAfter, payoff, type PerpLeg } from "./payoff";

const RELEASE = Date.UTC(2026, 11, 9, 19, 0);

/** $10,000 SOL long at 20x, $500 margin, m = 2% (as in payoff.test.ts). */
function ctx(pos: Partial<TicketContext["position"]> = {}): TicketContext {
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
  };
}

const quote = (over: Partial<CoverQuote> = {}): CoverQuote => ({
  venue: "World",
  marketId: "x",
  title: "",
  outcome: "the Fed's decision is “No change”",
  contracts: 500,
  premium: 20,
  payout: 500,
  impliedProbability: 0.04,
  executable: true,
  blockedReason: null,
  expiresAt: null,
  ...over,
});

const w = (id: string, at: number, low: number, high: number, close: number, kind: WindowMove["kind"] = "fomc"): WindowMove => ({ id, kind, at, low, high, close });

/** Four real FOMC dates: two with no change (2023-06-14, 2025-06-18), a hike (2023-02-01) and the 50 bp cut (2024-09-18). */
const HISTORY: ReleaseHistory = {
  symbol: "SOL",
  kind: "fomc",
  source: "reference",
  event: [
    w("fomc-2023-02-01", Date.UTC(2023, 1, 1, 19), -0.01, 0.02, 0.015),
    w("fomc-2023-06-14", Date.UTC(2023, 5, 14, 18), -0.04, 0.005, -0.02), // reaches a 3.06% liq
    w("fomc-2024-09-18", Date.UTC(2024, 8, 18, 18), -0.02, 0.03, 0.01),
    w("fomc-2025-06-18", Date.UTC(2025, 5, 18, 18), -0.005, 0.004, -0.003),
  ],
  quiet: [w("q1", 0, -0.002, 0.003, 0.001), w("q2", 0, -0.004, 0.001, -0.002), w("q3", 0, -0.035, 0.0, -0.01), w("q4", 0, -0.001, 0.001, 0)],
  window: { minutes: 90, releaseOffsetMinutes: 30 },
  asOf: "2026-12-08T00:00:00Z",
  dataThrough: "2026-12-05T00:00:00Z",
};

describe("windowPnl", () => {
  const leg: PerpLeg = { side: "long", notional: 10_000, collateral: 500, distance: 0.0306 };
  it("takes the whole collateral when the path reached liquidation, even if it closed higher", () => {
    expect(windowPnl(leg, { low: -0.031, high: 0.01, close: 0.02 })).toEqual({ pnl: -500, liquidated: true });
  });
  it("otherwise marks the notional at the close", () => {
    expect(windowPnl(leg, { low: -0.02, high: 0.01, close: -0.01 }).pnl).toBeCloseTo(-100, 9);
    const short = { ...leg, side: "short" as const };
    expect(windowPnl(short, { low: -0.02, high: 0.01, close: -0.01 }).pnl).toBeCloseTo(100, 9);
    expect(windowPnl(short, { low: -0.02, high: 0.04, close: -0.01 }).liquidated).toBe(true);
    expect(windowPnl({ ...leg, notional: 0 }, { low: -0.5, high: 0, close: -0.5 }).pnl).toBe(0);
  });
  it("adverse is the low for a long and the high for a short", () => {
    expect(adverse({ low: -0.03, high: 0.01 }, "long")).toBe(0.03);
    expect(adverse({ low: -0.03, high: 0.01 }, "short")).toBe(0.01);
  });
});

describe("eventRisk", () => {
  const r = eventRisk(HISTORY, "long", 0.0306, 0.01);
  it("counts past windows that reached the liq distance, release and quiet", () => {
    expect(r.n).toBe(4);
    expect(r.touched).toBe(1);
    expect(r.quietTouched).toBe(1);
    expect(r.max).toMatchObject({ id: "fomc-2023-06-14", move: 0.04 });
  });
  it("medians, tails beyond the model's σ, and the histogram covering every window", () => {
    // Adverse moves: 0.01, 0.04, 0.02, 0.005 → median 0.015.
    expect(r.median).toBeCloseTo(0.015, 12);
    expect(r.quietMedian).toBeCloseTo(0.003, 12);
    expect(r.ratio).toBeCloseTo(5, 9);
    expect(r.beyond1).toBe(2);
    expect(r.beyond3).toBe(1);
    expect(r.bins.reduce((s, b) => s + b.n, 0)).toBe(4);
    expect(r.quietBins.reduce((s, b) => s + b.n, 0)).toBe(4);
    expect(r.top).toBeGreaterThanOrEqual(0.04);
  });
  it("a short reads the highs", () => {
    const s = eventRisk(HISTORY, "short", 0.025, 0.01);
    expect(s.touched).toBe(1);
    expect(s.max?.id).toBe("fomc-2024-09-18");
  });
});

describe("replay", () => {
  const c = ctx();
  const before: PerpLeg = { side: "long", notional: 10_000, collateral: 500, distance: 0 };

  it("Timeout: the smaller position through every window, less today's cost, beside holding", () => {
    const t = timeoutTicket(c, { targetLeverage: 5 });
    const kept = keptFraction(t, 20, 5);
    const b = { ...before, distance: t.before.distance };
    const a = legAfter(t, "long", 10_000, 500, kept);
    const r = replay(HISTORY, { play: "timeout", before: b, after: a, cost: t.cost.total, quote: null, priced: t.executable });
    expect(r.limit).toBeNull();
    expect(r.summary.n).toBe(4);
    expect(r.summary.liqHeld).toBe(1);
    expect(r.summary.liqWith).toBe(0);
    expect(r.summary.liqAvoided).toBe(1);
    const june = r.events.find((e) => e.id === "fomc-2023-06-14")!;
    expect(june.hold).toBe(-500);
    expect(june.with).toBeCloseTo(a.notional * -0.02 - t.cost.total, 9);
    expect(r.summary.costTotal).toBeCloseTo(4 * t.cost.total, 9);
    expect(r.summary.avgSaved).toBeCloseTo(r.events.reduce((s, e) => s + e.with - e.hold, 0) / 4, 9);
    expect(r.summary.totalHeld).toBeCloseTo(r.events.reduce((s, e) => s + e.hold, 0), 9);
  });

  it("Hedge: pays when the Fed's actual decision lands in the bracket bought", () => {
    const q = quote();
    const t = hedgeTicket(c, q);
    const b = { ...before, distance: t.before.distance };
    const r = replay(HISTORY, { play: "hedge", before: b, after: b, cost: t.cost.total, quote: q, priced: true });
    // "No change" landed in June 2023 and June 2025, not on the hike or the cut.
    expect(r.events.map((e) => e.paid)).toEqual([false, true, false, true]);
    expect(r.events.map((e) => e.decisionBps)).toEqual([25, 0, -50, 0]);
    expect(r.summary.hits).toBe(2);
    const june = r.events[1]!;
    expect(june.with).toBeCloseTo(-500 - t.cost.total + 500, 9);
    // A long's hawkish bracket never landed in these four.
    const hawk = replay(HISTORY, { play: "hedge", before: b, after: b, cost: t.cost.total, quote: quote({ outcome: "the Fed's decision is “50+ bps increase”" }), priced: true });
    expect(hawk.summary.hits).toBe(0);
    expect(hawk.summary.totalWith).toBeCloseTo(hawk.summary.totalHeld - 4 * t.cost.total, 9);
  });

  it("Hedge on a release that is not a Fed decision replays holding only, and says why", () => {
    const q = quote();
    const t = hedgeTicket(c, q);
    const b = { ...before, distance: t.before.distance };
    const cpi: ReleaseHistory = { ...HISTORY, kind: "cpi", event: HISTORY.event.map((x) => ({ ...x, kind: "cpi" })) };
    const r = replay(cpi, { play: "hedge", before: b, after: b, cost: t.cost.total, quote: q, priced: true });
    expect(r.limit).toMatch(/Fed decision/);
    expect(r.events.every((e) => e.with === e.hold && e.paid === null)).toBe(true);
    expect(r.summary.costTotal).toBe(0);
  });

  it("Floor: pays when the window closes against the position, whatever the low did", () => {
    const q = quote({ outcome: "SOL closes the hour below where it opened" });
    const t = floorTicket(c, q);
    const b = { ...before, distance: t.before.distance };
    const r = replay(HISTORY, { play: "floor", before: b, after: b, cost: t.cost.total, quote: q, priced: true });
    expect(r.events.map((e) => e.paid)).toEqual([false, true, false, true]);
    expect(r.summary.hitRate).toBe(0.5);
  });

  it("without a quote, a cover replays as held and says so", () => {
    const t = hedgeTicket(c, null);
    const b = { ...before, distance: t.before.distance };
    const r = replay(HISTORY, { play: "hedge", before: b, after: b, cost: 0, quote: null, priced: false });
    expect(r.limit).toMatch(/No live quote/);
    expect(r.summary.hits).toBe(0);
    expect(r.events.every((e) => e.with === e.hold)).toBe(true);
  });

  it("Shield: the better-margined position avoids the liquidation the window would have caused", () => {
    const t = shieldTicket(c, { amount: 500 });
    const b = { ...before, distance: t.before.distance };
    const a = legAfter(t, "long", 10_000, 500, 1);
    expect(a.distance).toBeGreaterThan(0.04);
    const r = replay(HISTORY, { play: "shield", before: b, after: a, cost: t.cost.total, quote: null, priced: t.executable });
    expect(r.summary.liqWith).toBe(0);
    expect(r.events[1]!.with).toBeCloseTo(10_000 * -0.02 - t.cost.total, 9);
  });
});

describe("maxDrawdown and niceTop", () => {
  it("is the largest fall from a running peak, the start counting as 0", () => {
    expect(maxDrawdown([100, -50, -80, 200, -10])).toBe(130);
    expect(maxDrawdown([-30, 10])).toBe(30);
    expect(maxDrawdown([5, 5])).toBe(0);
  });
  it("rounds an axis end up to a round number", () => {
    expect(niceTop(0.037)).toBeCloseTo(0.04, 12);
    expect(niceTop(0.011)).toBeCloseTo(0.015, 12);
    expect(niceTop(0)).toBe(0.01);
  });
});

describe("breakEvenMove", () => {
  it("Timeout beats holding past cost ÷ (cut notional)", () => {
    const c = ctx();
    const t = timeoutTicket(c, { targetLeverage: 5 });
    const kept = keptFraction(t, 20, 5);
    const po = payoff({ ticket: t, side: "long", notional: 10_000, collateral: 500, kept, quote: null });
    const m = breakEvenMove(po, "long", 0.05, 5000)!;
    expect(m).toBeCloseTo(t.cost.total / (10_000 * (1 - kept)), 4);
  });
  it("a decision hedge that misses never catches up on price", () => {
    const c = ctx();
    const t = hedgeTicket(c, quote());
    const po = payoff({ ticket: t, side: "long", notional: 10_000, collateral: 500, kept: 1, quote: quote() });
    expect(breakEvenMove(po, "long", 0.02)).toBeNull();
  });
});

describe("rankActions", () => {
  it("ranks priced plays by 3σ loss avoided per dollar, unpriced last, with a reason", () => {
    const c = ctx();
    const timeout = timeoutTicket(c, { targetLeverage: 5 });
    const flat = timeoutTicket(c, { targetLeverage: 0 });
    const hedge = hedgeTicket(c, null);
    const out = rankActions([
      { method: "hedge", ticket: hedge, size: "Quote on open", priced: false },
      { method: "timeout", ticket: timeout, size: "Cut 20x → 5x", priced: true },
      { method: "flat", ticket: flat, size: "Close all", priced: true },
    ]);
    expect(out.at(-1)!.method).toBe("hedge");
    expect(out.at(-1)!.why).toBe(hedge.blockedReason);
    for (const a of out.slice(0, 2)) {
      expect(a.avoided).toBeCloseTo(Math.max(0, a.ticket.worstCaseWithout - a.ticket.worstCase), 9);
      expect(a.perDollar).toBeCloseTo(a.avoided / a.ticket.cost.total, 9);
    }
    expect(out[0]!.perDollar).toBeGreaterThanOrEqual(out[1]!.perDollar);
    expect(out[0]!.why).toMatch(/liq odds/i);
  });
});
