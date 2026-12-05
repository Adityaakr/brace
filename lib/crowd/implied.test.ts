import { describe, expect, it } from "vitest";
import { quietTouch } from "@/lib/odds/touch";
import { crowdLiqOdds, disagrees, fitTouchVol, toLadder, type Ladder } from "./implied";
import type { CrowdMarket } from "./types";

const NOW = Date.UTC(2026, 11, 5, 12);
const DAY = 86_400_000;
const SPOT = 60;

/** A ladder priced exactly by the model at `vol`, so the fit must recover it. */
function synthetic(vol: number, days = 3, volumeUsd: number | null = 120_000): Ladder {
  const minutes = (days * DAY) / 60_000;
  const strikes = [30, 40, 45, 50, 55, 65, 70, 80, 90].map((k) => {
    const direction = k < SPOT ? ("down" as const) : ("up" as const);
    const d = direction === "down" ? 1 - k / SPOT : k / SPOT - 1;
    return { strike: k, direction, prob: quietTouch(d, direction === "down" ? "long" : "short", vol, minutes) };
  });
  return { source: "polymarket", title: "SOL this week", url: "https://polymarket.com/event/x", volumeUsd, closesAt: NOW + days * DAY, asOf: NOW, strikes };
}

describe("crowd-implied liquidation odds", () => {
  it("recovers the volatility a ladder was priced at", () => {
    for (const vol of [0.5, 0.9, 1.6]) {
      const fit = fitTouchVol(synthetic(vol), SPOT, NOW, "long", 0.1)!;
      expect(fit.vol).toBeCloseTo(vol, 2);
      expect(fit.rmse).toBeLessThan(1e-3);
    }
  });

  it("evaluates the fitted curve at the position's own level and hold", () => {
    const r = crowdLiqOdds([synthetic(0.9)], { side: "long", distance: 0.12, spot: SPOT, until: NOW + 4 * DAY, now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.crowd.probability).toBeCloseTo(quietTouch(0.12, "long", 0.9, (4 * DAY) / 60_000), 3);
    expect(r.crowd.nearest.strike).toBe(50); // 16.7% away vs 8.3% for 55: nearer in log terms to 12%
    expect(r.crowd.venueLabel).toBe("Polymarket");
  });

  it("says why there is no crowd price instead of guessing", () => {
    const q = { side: "long" as const, distance: 0.12, spot: SPOT, until: NOW + 4 * DAY, now: NOW };
    expect(crowdLiqOdds([], q)).toEqual({ ok: false, reason: "no-ladder" });
    expect(crowdLiqOdds([synthetic(0.9, 3, 9_000)], q)).toEqual({ ok: false, reason: "thin" });
    expect(crowdLiqOdds([synthetic(0.9, 3, null)], q)).toEqual({ ok: false, reason: "thin" });
    // 20x: a 3% move, and the nearest downside strike is 8% away (> 2x).
    expect(crowdLiqOdds([synthetic(0.9)], { ...q, distance: 0.03 })).toEqual({ ok: false, reason: "no-strike-near" });
    expect(crowdLiqOdds([{ ...synthetic(0.9), closesAt: NOW - 1 }], q)).toEqual({ ok: false, reason: "expired" });
  });

  it("prefers the ladder whose expiry is closest to the end of the hold", () => {
    const week = synthetic(0.9, 2);
    const month = { ...synthetic(1.2, 26), title: "SOL this month" };
    const r = crowdLiqOdds([week, month], { side: "short", distance: 0.1, spot: SPOT, until: NOW + 20 * DAY, now: NOW });
    expect(r.ok && r.crowd.market).toBe("SOL this month");
  });

  it("flags disagreement above 2x, never on noise", () => {
    expect(disagrees(0.1, 0.31)).toBe(true);
    expect(disagrees(0.31, 0.1)).toBe(true);
    expect(disagrees(0.2, 0.3)).toBe(false);
    expect(disagrees(0.001, 0.004)).toBe(false);
    expect(disagrees(0, 0.2)).toBe(true);
  });

  it("reduces a crowd market to a ladder, dropping settled and degenerate strikes", () => {
    const m = {
      id: "polymarket:1",
      source: "polymarket",
      topic: "crypto-targets",
      key: "sol-week",
      title: "SOL this week",
      shape: "touch",
      headline: "",
      volumeUsd: 1e5,
      closesAt: NOW + DAY,
      url: "u",
      asOf: NOW,
      outcomes: [
        { label: "↓ 50", prob: 0.4, bid: null, ask: null, ref: "a", strike: 50, direction: "down" },
        { label: "↓ 55", prob: 1, bid: null, ask: null, ref: "b", strike: 55, direction: "down", settled: true },
        { label: "↑ 70", prob: 0, bid: null, ask: null, ref: "c", strike: 70, direction: "up" },
      ],
    } satisfies CrowdMarket;
    expect(toLadder(m)!.strikes).toEqual([{ strike: 50, direction: "down", prob: 0.4 }]);
    expect(toLadder({ ...m, shape: "binary" })).toBeNull();
  });
});
