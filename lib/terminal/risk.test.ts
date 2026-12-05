import { describe, expect, it } from "vitest";
import type { Position } from "@/lib/types";
import { isolatedDistance } from "@/lib/odds/distance";
import { holdForDistance } from "@/lib/odds/engine";
import { bandOf, leverageForHold, riskSummary, roughDigits, roughLiqPrice, type RiskEvent } from "./risk";

describe("roughLiqPrice / roughDigits (the deck's liquidation note)", () => {
  it("quotes the price against the side at three significant digits", () => {
    expect(roughLiqPrice(66.58, 0.045, "long")).toBe(63.6);
    expect(roughLiqPrice(66.58, 0.045, "short")).toBe(69.6);
    expect(roughLiqPrice(104_499, 0.045, "long")).toBe(99_800);
    expect(roughDigits(63.6)).toBe(1);
    expect(roughDigits(99_800)).toBe(0);
    expect(roughDigits(0.0123)).toBe(4);
  });

  it("has nothing to quote at zero, below it, or without a mark", () => {
    // A 1x long: the distance can round to a hair over or under 1.
    expect(roughLiqPrice(66.58, 1 + Number.EPSILON, "long")).toBeNull();
    expect(roughLiqPrice(66.58, 1 - Number.EPSILON, "long")).toBeNull();
    expect(roughLiqPrice(66.58, (1 - 1 / 60) / (1 - 1 / 60), "long")).toBeNull();
    expect(roughLiqPrice(null, 0.05, "long")).toBeNull();
    expect(roughLiqPrice(0, 0.05, "long")).toBeNull();
    expect(roughLiqPrice(-5, 0.05, "short")).toBeNull();
    expect(roughLiqPrice(66.58, null, "short")).toBeNull();
    expect(roughLiqPrice(66.58, Infinity, "short")).toBeNull();
    expect(roughDigits(0)).toBe(0);
    expect(roughDigits(Number.NaN)).toBe(0);
  });
});

describe("riskSummary: hold-through odds for the badge", () => {
  const DAY = 86_400_000;
  const now = Date.UTC(2026, 11, 5, 12);
  const ev = (id: string, kind: "fomc" | "cpi" | "jobs", at: number): RiskEvent => ({ id, kind, releaseAt: at, short: id, title: id, moves: ["crypto", "equities", "fx", "commodities"] });
  const events = [ev("past", "jobs", now - 3 * DAY), ev("fed", "fomc", now + 4.3 * DAY), ev("cpi", "cpi", now + 5 * DAY)];
  const long10: Position = {
    id: "p",
    symbol: "SOL",
    side: "long",
    size: 100,
    entryPrice: 60,
    markPrice: 60,
    notional: 6_000,
    collateral: 600,
    leverage: 10,
    maintenanceRate: 0.02,
    marginMode: "isolated",
    otherMaintenanceMargin: 0,
  } as Position;

  it("runs the hold from now to the end of the next release's window, through that release", () => {
    const r = riskSummary(long10, "crypto", events, now, { annualVol: 0.7, volSource: "config" });
    expect(r.next!.event.id).toBe("fed");
    expect(r.releases.map((e) => e.id)).toEqual(["fed"]);
    expect(r.hold!.to).toBe(now + 4.3 * DAY + 60 * 60_000);
    // A 10x SOL long held 4.3 days at 70% vol: ~20% (the judge's Gaussian 26%, less with t(4) tails at
    // the same variance), far above the 90-minute window, and never "Low".
    expect(r.hold!.touch).toBeGreaterThan(0.15);
    expect(r.hold!.touch).toBeGreaterThan(20 * r.next!.withEvent);
    expect(bandOf(r.hold!.touch)).not.toBe("calm");
  });

  it("prices with live vol when the terminal has it", () => {
    const calm = riskSummary(long10, "crypto", events, now, { annualVol: 0.4, volSource: "realized" });
    const wild = riskSummary(long10, "crypto", events, now, { annualVol: 1.35, volSource: "realized" });
    expect(wild.hold!.touch).toBeGreaterThan(calm.hold!.touch);
    expect(wild.next!.inputs.volSource).toBe("realized");
  });

  describe("leverageForHold: Fix my odds", () => {
    const r = riskSummary(long10, "crypto", events, now, { annualVol: 0.7, volSource: "config" });
    const q = { symbol: "SOL", side: "long" as const, maintenanceRate: 0.02, assetClass: "crypto" as const, annualVol: 0.7 };
    const odds = (lev: number) => holdForDistance(isolatedDistance("long", 1 / lev, 0.02), "long", "SOL", "crypto", 0.7, r.releases[0]!, r.releases, now).touch;

    it("picks the largest whole leverage under the target through the same hold", () => {
      for (const accept of [0.05, 0.1]) {
        const fix = leverageForHold(q, r.next!.event, r.releases, now, accept, 25)!;
        expect(fix.leverage).toBeGreaterThanOrEqual(1);
        expect(fix.leverage).toBeLessThan(10); // 10x is ~20% through this hold
        expect(fix.odds).toBeLessThanOrEqual(accept);
        expect(fix.odds).toBeCloseTo(odds(fix.leverage), 10);
        expect(odds(fix.leverage + 1)).toBeGreaterThan(accept);
      }
    });

    it("is capped at the market max, and null when not even 1x fits", () => {
      const generous = leverageForHold(q, r.next!.event, r.releases, now, 0.99, 3)!;
      expect(generous.leverage).toBe(3);
      // A 1x long cannot be liquidated (its level is at zero); a 1x short can, at absurd vol.
      expect(leverageForHold({ ...q, annualVol: 25 }, r.next!.event, r.releases, now, 0.001, 25)!.leverage).toBe(1);
      expect(leverageForHold({ ...q, side: "short", annualVol: 25 }, r.next!.event, r.releases, now, 0.001, 25)).toBeNull();
    });
  });
});
