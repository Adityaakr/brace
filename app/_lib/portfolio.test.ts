import { describe, expect, it } from "vitest";
import { parseFills, parseFunding, parseOrders, parsePnl, parseTransfers, userNotFound, volumeSince } from "./portfolio";

// Shapes as Phoenix returns them (trimmed from live responses, 2026-12-04).
const FILL = {
  marketSymbol: "SNDK",
  signature: "4VGa",
  timestamp: "2026-12-04T05:38:26Z",
  baseLotsDelta: "-10.48",
  virtualQuoteLotsDelta: "1056.211929",
  price: "95.63999999999999",
  realizedPnl: "-53.904729",
  fees: "0.315727",
  liquidity: "taker",
  tradeType: "market",
};

describe("portfolio parsers", () => {
  it("reads a fill: sell side from a negative base delta, value as size × fill price", () => {
    const [f] = parseFills({ data: [FILL] });
    // The quote delta (1056.21) is this close's entry cost: it minus the value traded is the realized loss.
    expect(f).toMatchObject({ symbol: "SNDK", side: "sell", size: 10.48, fee: 0.315727, realizedPnl: -53.904729, liquidity: "taker", closes: true, liquidation: false });
    expect(f.notional).toBeCloseTo(10.48 * 95.64, 6);
    expect(1056.211929 - f.notional).toBeCloseTo(-f.realizedPnl, 4);
    expect(f!.at).toBe(Date.parse("2026-12-04T05:38:26Z"));
  });

  it("reads funding events and normalises the side", () => {
    const [x] = parseFunding({ events: [{ timestamp: "2026-12-04T05:00:00Z", symbol: "ANT", fundingPayment: "0.202335", fundingRatePercentage: "0.000604", positionSize: "-289.05", positionSide: "Short" }] });
    expect(x).toMatchObject({ symbol: "ANT", payment: 0.202335, ratePct: 0.000604, size: 289.05, side: "short" });
  });

  it("reads collateral history", () => {
    const [t] = parseTransfers({ data: [{ symbol: "USDC", category: "deposit", valueUsd: 8000, traderSubaccountIndex: 0, signature: "RAPi", timestamp: "2026-12-03T18:44:46Z" }] });
    expect(t).toMatchObject({ kind: "deposit", asset: "USDC", amountUsd: 8000, subaccount: 0 });
  });

  it("reads orders with string or numeric sides and epoch-second timestamps", () => {
    const rows = parseOrders({
      data: [
        { orderSequenceNumber: "7", marketSymbol: "SOL", status: "active", side: "bid", price: "60", baseQty: "2", remainingBaseQty: "2", filledBaseQty: "0", placedAt: 1796360400 },
        { orderSequenceNumber: "8", marketSymbol: "SOL", status: "filled", side: 1, price: "70", baseQty: "1", remainingBaseQty: "0", filledBaseQty: "1", placedAt: null },
      ],
    });
    expect(rows[0]).toMatchObject({ side: "buy", price: 60, remaining: 2, placedAt: 1796360400_000 });
    expect(rows[1]).toMatchObject({ side: "sell", filled: 1, placedAt: null });
  });

  it("turns cumulative PnL into a series that starts at zero", () => {
    const pts = parsePnl([
      { timestamp: 2, endTime: 2, cumulativePnl: -1000, unrealizedPnl: 500, cumulativeFundingPayment: -10, cumulativeTakerFee: 100, cumulativeMakerFee: 1 },
      { timestamp: 1, endTime: 1, cumulativePnl: -1200, unrealizedPnl: 400, cumulativeFundingPayment: -5, cumulativeTakerFee: 90, cumulativeMakerFee: 1 },
    ])!;
    expect(pts.map((p) => p.t)).toEqual([1000, 2000]);
    expect(pts[0]).toEqual({ t: 1000, pnl: 0, fees: 0, funding: 0 });
    expect(pts[1]).toEqual({ t: 2000, pnl: 300, fees: 10, funding: -5 });
    expect(parsePnl([])).toBeNull();
    expect(parsePnl(null)).toBeNull();
  });

  it("flags volume as partial when the fills read do not reach back to the window start", () => {
    const fills = parseFills({ data: [FILL, { ...FILL, timestamp: "2026-12-04T01:00:00Z", baseLotsDelta: "1", price: "100" }] });
    const since = Date.parse("2026-12-03T00:00:00Z");
    const v = volumeSince(fills, since, false);
    expect(v.usd).toBeCloseTo(10.48 * 95.64 + 100, 6);
    expect(v.partial).toBe(true);
    expect(volumeSince(fills, since, true).partial).toBe(false);
  });


  it("reads an open and its liquidation (a real account, Dec 4 2026): value traded, the close, and who closed it", () => {
    const open = { marketSymbol: "SOL", signature: "4V87", timestamp: "2026-12-04T11:50:35Z", instructionType: "PlaceMarketOrder", baseLotsBefore: "0", baseLotsAfter: "0.09", baseLotsDelta: "0.09", virtualQuoteLotsDelta: "-6.0336", price: "67.04", realizedPnl: "0", fees: "0.002112", liquidity: "taker", tradeType: "market" };
    const liq = { marketSymbol: "SOL", signature: "5Cd8", timestamp: "2026-12-04T22:47:31Z", instructionType: "LiquidateViaMarketOrder", baseLotsBefore: "0.09", baseLotsAfter: "0", baseLotsDelta: "-0.09", virtualQuoteLotsDelta: "6.0336", price: "56", realizedPnl: "-0.9936", fees: "0.001764", liquidity: "taker", tradeType: "liquidation" };
    const [l, o] = parseFills({ data: [liq, open] });
    expect(o).toMatchObject({ side: "buy", closes: false, liquidation: false });
    expect(o.notional).toBeCloseTo(6.0336, 6);
    expect(l).toMatchObject({ side: "sell", closes: true, liquidation: true, realizedPnl: -0.9936 });
    expect(l.notional).toBeCloseTo(5.04, 6);
    expect(volumeSince([l, o], Date.parse("2026-12-01T00:00:00Z"), true).usd).toBeCloseTo(11.0736, 6);
  });

  it("reads a changed or truncated answer as no rows, never a crash", () => {
    for (const bad of [null, {}, { data: null }, { data: "x" }, { data: [null, 1, "row"] }, { data: { 0: FILL } }]) {
      expect(parseFills(bad as never)).toEqual([]);
      expect(parseTransfers(bad as never)).toEqual([]);
      expect(parseOrders(bad as never)).toEqual([]);
    }
    expect(parseFunding({ events: "nope" } as never)).toEqual([]);
    expect(parsePnl({ not: "an array" })).toBeNull();
    expect(parsePnl([null, "x"])).toBeNull();
  });

  it("keeps good rows next to junk ones, with numbers it cannot read as 0", () => {
    const rows = parseFills({ data: [null, FILL, { ...FILL, price: "NaN", fees: undefined, timestamp: "garbage" }] });
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ symbol: "SNDK", price: 0, fee: 0, at: 0 });
  });
});

describe("a wallet Phoenix has no user for", () => {
  it("is Phoenix's own 404 answer, not any 404", () => {
    expect(userNotFound({ error: "User not found" })).toBe(true);
    expect(userNotFound({ error: "Not Found" })).toBe(false);
    expect(userNotFound(null)).toBe(false);
    expect(userNotFound("User not found")).toBe(false);
  });
  it("reads as no history: empty tables and no PnL points, not a failure", () => {
    expect(parsePnl({})).toBeNull();
    expect(parseFills({})).toEqual([]);
    expect(parseFunding({})).toEqual([]);
    expect(parseTransfers({})).toEqual([]);
    expect(parseOrders({})).toEqual([]);
  });
});
