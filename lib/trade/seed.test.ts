import { describe, expect, it } from "vitest";
import { solLong20x, JOBS_TEST_EVENT } from "@/lib/odds/fixtures";
import type { Account } from "@/lib/types";
import { timeoutTicket } from "./plays";
import { contextOf, crossFree, findPosition, keyFromPositionId, positionKey, toTicketSeed, trimBook } from "./seed";

const position = solLong20x({ subaccountIndex: 2 });
const account: Account = {
  authority: "W",
  slot: 1,
  fetchedAt: 0,
  positions: [position],
  cross: { equity: 900, maintenanceMargin: 100, initialMargin: 200, riskTier: "safe" },
  totalEquity: 1_400,
  empty: false,
};

describe("seed", () => {
  it("keys positions by symbol and subaccount, case-insensitively", () => {
    expect(positionKey(position)).toBe("SOL-2");
    expect(findPosition(account, "sol-2")).toBe(position);
    expect(findPosition(account, "SOL-1")).toBeUndefined();
    // A malformed key (a "%" that does not decode) finds nothing instead of throwing URIError.
    expect(findPosition(account, "%")).toBeUndefined();
    expect(findPosition(account, "SOL-2%")).toBeUndefined();
  });

  it("derives the route key from a lib position id, and the key finds the position back", () => {
    expect(keyFromPositionId("Auth111:0:2:SOL")).toBe("SOL-2");
    expect(keyFromPositionId("Auth111:0:0:BTC")).toBe("BTC-0");
    expect(keyFromPositionId("bad")).toBeNull();
    expect(keyFromPositionId("a:0:x:SOL")).toBeNull();
    expect(findPosition(account, keyFromPositionId(`W:0:${position.subaccountIndex}:${position.symbol}`)!)).toBe(position);
  });

  it("free cross collateral is equity above initial margin", () => {
    expect(crossFree(account)).toBe(700);
    expect(crossFree({ cross: null })).toBe(0);
    expect(crossFree({ cross: { equity: 50, maintenanceMargin: 10, initialMargin: 80, riskTier: "x" } })).toBe(0);
  });

  it("trims the book", () => {
    const lv = Array.from({ length: 100 }, (_, i) => [100 - i, 1] as [number, number]);
    const b = trimBook({ symbol: "SOL", bids: lv, asks: lv, mid: 100, asOf: 1 }, 10);
    expect(b?.bids).toHaveLength(10);
    expect(trimBook(null)).toBeNull();
  });

  it("round-trips into a priced ticket with the engine's model", () => {
    const seed = toTicketSeed({
      account,
      position,
      event: JOBS_TEST_EVENT,
      takerFee: 0.00035,
      book: null,
      builderFeeBps: 0,
      flightRouted: false,
      defaultSlippageBps: 50,
      maxSlippageBps: 300,
      solUsd: 150,
      demo: false,
    });
    expect(JSON.parse(JSON.stringify(seed))).toEqual(seed);
    expect(seed.model.windowMinutes).toBe(90);
    const t = timeoutTicket(contextOf(seed), { targetLeverage: 5 });
    expect(t.before.withEvent).toBeGreaterThan(t.after.withEvent);
  });
});
