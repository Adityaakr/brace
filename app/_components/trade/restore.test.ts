import { describe, expect, it } from "vitest";
import type { Plan } from "@/lib/trade/plans";
import { cutDoneOf, restoreOffset, restorePlan } from "./restore";

const MIN = 60_000;
const plan: Plan = {
  id: "p1",
  play: "timeout",
  authority: "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T",
  symbol: "SOL",
  subaccountIndex: 0,
  positionSide: "long",
  eventId: "fed-2026-12-09",
  eventTitle: "Fed decision",
  slippageBps: 50,
  createdAt: 0,
  legs: [],
  timeout: { originalSize: 10, targetLeverage: 5, eventShort: "Fed", offsetMin: 60, restoreAt: 123 },
};

describe("Timeout restore, client side", () => {
  it("maps the restore choice to the offsets the reminder service sends at", () => {
    expect(restoreOffset(30 * MIN)).toBe(30);
    expect(restoreOffset(60 * MIN)).toBe(60);
    expect(restoreOffset(120 * MIN)).toBe(120);
  });

  it("registers what the fill cut, never more than the position held", () => {
    expect(cutDoneOf(plan, 6, "sig")).toMatchObject({ originalSize: 10, cutSize: 6, offsetMin: 60, side: "long", eventShort: "Fed", cutSignature: "sig" });
    expect(cutDoneOf(plan, 12, "sig")!.cutSize).toBe(10);
    expect(cutDoneOf(plan, 0, "sig")).toBeNull();
    expect(cutDoneOf({ ...plan, timeout: undefined }, 6, "sig")).toBeNull();
  });

  it("restores the cut, less anything already back, and stops on a flipped or full position", () => {
    const v = { side: "long" as const, originalSize: 10, cutSize: 6 };
    const at = (size: number, side: "long" | "short" = "long") => ({ size, side, leverage: 5, markPrice: 100 });
    expect(restorePlan(v, at(4))).toMatchObject({ size: 6, blocked: false, note: null });
    expect(restorePlan(v, at(7))).toMatchObject({ size: 3, blocked: false });
    expect(restorePlan(v, at(10))).toMatchObject({ size: 0, blocked: true });
    expect(restorePlan(v, at(2, "short"))).toMatchObject({ size: 0, blocked: true });
    expect(restorePlan(v, at(0))).toMatchObject({ size: 6, blocked: false, tone: "warn" });
    expect(restorePlan(v, null)).toMatchObject({ size: 6, blocked: false, tone: "warn" });
  });
});
