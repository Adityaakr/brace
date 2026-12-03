import { describe, expect, it } from "vitest";
import type { GateDecision, Ticket } from "@/lib/markets/types";
import { pickCover, toCoverQuote } from "./useCover";

function ticket(kind: Ticket["kind"], cost: number, legs = 1): Ticket {
  return {
    id: `${kind}-${cost}`,
    kind,
    venue: "kalshi",
    positionId: "p",
    eventId: "e",
    title: `${kind} ${cost}`,
    summary: "",
    legs: Array.from({ length: legs }, (_, i) => ({
      venue: "kalshi" as const,
      marketTicker: `M${i}`,
      side: "yes" as const,
      label: `Below ${100 - i}`,
      contracts: 10,
      wanted: 10,
      avgPrice: 0.1,
      worstPrice: 0.12,
      premium: 1,
      fee: 0.1,
      cost: cost / legs,
      levels: 1,
      url: "https://kalshi.com",
    })),
    cost,
    maxPayout: 10 * legs,
    lossAtLiq: 50,
    keepIfRight: -cost,
    worstCase: -50 - cost,
    coveredLoss: -40,
    impliedPayoutOdds: 0.1,
    fill: "full",
    caveats: [],
    expiresAt: 1,
    quotedAt: 0,
  };
}

const gate = (allowed: boolean): GateDecision => ({
  venue: "kalshi",
  allowed,
  mode: "external",
  ipCountry: "US",
  attestedCountry: null,
  reasons: allowed ? [] : ["Kalshi is not available in IN."],
});

describe("cover quotes", () => {
  it("picks the cheapest ticket of the kind, falling back to touch for Floor", () => {
    const ts = [ticket("hedge", 5), ticket("hedge", 3), ticket("touch", 2), ticket("floor", 9)];
    expect(pickCover(ts, "hedge")?.cost).toBe(3);
    expect(pickCover(ts, "floor")?.kind).toBe("floor");
    expect(pickCover([ticket("touch", 4), ticket("touch", 1)], "floor")?.cost).toBe(1);
    expect(pickCover([], "hedge")).toBeNull();
  });

  it("maps a ticket and the gate's verdict onto CoverQuote", () => {
    const ok = toCoverQuote(ticket("floor", 6, 3), gate(true));
    expect(ok).toMatchObject({ venue: "Kalshi", contracts: 30, premium: 6, payout: 30, executable: true, blockedReason: null });
    expect(ok.outcome).toMatch(/^3-strike ladder/);
    const blocked = toCoverQuote(ticket("hedge", 2), gate(false));
    expect(blocked.executable).toBe(false);
    expect(blocked.blockedReason).toBe("Kalshi is not available in IN.");
    expect(toCoverQuote(ticket("hedge", 2), null).executable).toBe(false);
  });
});
