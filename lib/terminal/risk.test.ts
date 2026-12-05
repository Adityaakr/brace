import { describe, expect, it } from "vitest";
import type { Position } from "@/lib/types";
import { bandOf, riskSummary, roughDigits, roughLiqPrice, type RiskEvent } from "./risk";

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
});
