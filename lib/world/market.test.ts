import { describe, expect, it } from "vitest";
import book from "./__fixtures__/market/orderbook.json";
import market from "./__fixtures__/market/market.json";
import pct from "./__fixtures__/market/pct.json";
import trades from "./__fixtures__/market/trades.json";
import { cents, depthLadder, multiple, parseBook, parsePercentHistory, parseRoundSlug, parseTrades, renderRule, roundSlug, rulesOf, tradeLine } from "./market";
import { parseMarket } from "./parse";

/** Recorded from World's Metadata API for WXSOL60M-26DEC081300-60 on Dec 8, 2026 (signer wallets removed). */
const MINTS = { yes: book.yesMint, no: book.noMint };

describe("World market view parsers", () => {
  it("reads both sides of the top of book, timestamps in ms", () => {
    const b = parseBook(book);
    expect(b.yes).toEqual({ bid: 0.31069079, ask: 0.62083504, bidQty: 16.112293, askQty: 16.112293, at: 1796738183000 });
    expect(b.no?.ask).toBeCloseTo(0.689316, 6);
    expect(parseBook({ yes: { bid: "1.2", ask: null } }).yes).toMatchObject({ bid: null, ask: null });
    expect(() => parseBook(null)).toThrow();
  });

  it("turns swaps into fills: buys spend CASH for contracts, sells the reverse, newest first", () => {
    const t = parseTrades(trades, MINTS);
    expect(t).toHaveLength(7);
    expect(t.map((x) => x.at)).toEqual([...t.map((x) => x.at)].sort((a, b) => b - a));
    const first = t[0];
    expect(first).toMatchObject({ outcome: "no", action: "buy", signature: expect.stringMatching(/^34j6/) });
    expect(first.usd).toBeCloseTo(0.999338, 6);
    expect(first.contracts).toBeCloseTo(1.860913, 6);
    expect(first.price).toBeCloseTo(0.999338 / 1.860913, 6);
    const sell = t.find((x) => x.action === "sell")!;
    expect(sell.usd).toBeLessThan(sell.contracts);
    expect(t.every((x) => x.price === null || (x.price > 0 && x.price < 1.5))).toBe(true);
  });

  it("falls back to the mints when a fill has no side, and skips redemptions", () => {
    const raw = {
      trades: [
        { kind: "swap", signature: "a", eventIndex: 1, blockTimestamp: 10, inputMint: "CASH", inputAmount: "500000", outputMint: MINTS.yes, outputAmount: "1000000" },
        { kind: "swap", signature: "b", eventIndex: 1, blockTimestamp: 11, inputMint: MINTS.no, inputAmount: "2000000", outputMint: "CASH", outputAmount: "600000" },
        { kind: "redeem", signature: "c", blockTimestamp: 12, inputMint: MINTS.no, inputAmount: "1", outputMint: "CASH", outputAmount: "1" },
        { kind: "swap", signature: "d", blockTimestamp: 13, inputMint: "x", inputAmount: "1", outputMint: "y", outputAmount: "1" },
      ],
    };
    const t = parseTrades(raw, MINTS);
    expect(t.map((x) => [x.signature, x.action, x.outcome])).toEqual([
      ["b", "sell", "no"],
      ["a", "buy", "yes"],
    ]);
    expect(t[1].price).toBeCloseTo(0.5, 9);
  });

  it("reads the probability history oldest first, dropping points outside 0–1", () => {
    const h = parsePercentHistory(pct);
    expect(h.length).toBeGreaterThan(10);
    expect(h[0]).toEqual({ t: 1796734859000, p: 0.498445005 });
    expect(h.every((p, i) => i === 0 || p.t >= h[i - 1].t)).toBe(true);
    expect(parsePercentHistory({ points: [{ ts: 2, percentage: 1.4 }, { ts: 1, percentage: 0.2 }] })).toEqual([{ t: 1000, p: 0.2 }]);
  });

  it("renders World's rule templates with UTC times and the source", () => {
    const rules = rulesOf(market);
    expect(rules[0]).toBe(
      "If the Chainlink SOL/USD 60-second time-weighted average price at Dec 8, 2026, 14:00 UTC is at least the Chainlink SOL/USD 60-second time-weighted average price at Dec 8, 2026, 13:00 UTC, then the market resolves to Yes.",
    );
    expect(rules.length).toBe(2);
    expect(parseMarket(market).rules).toEqual(rules);
    // Third-party text: control and bidi characters go, unknown tokens keep their name, length is capped.
    expect(renderRule({ template: "a‮{x}\u0007 {y}", tokens: { x: { type: "string", value: "b" } } })).toBe("a b y");
    expect(renderRule({ template: "z".repeat(900) })!.length).toBe(600);
    expect(renderRule(null)).toBeNull();
  });

  it("builds a depth ladder from growing quotes: marginal price per rung, running totals", () => {
    const d = depthLadder([
      { usd: 25, contracts: 80 },
      { usd: 5, contracts: 17 },
      { usd: 100, contracts: 300 },
      { usd: 500, contracts: 290 }, // the book moved between quotes: dropped
    ]);
    expect(d.map((l) => l.cumUsd)).toEqual([5, 25, 100]);
    expect(d[1].usd).toBe(20);
    expect(d[1].contracts).toBe(63);
    expect(d[1].price).toBeCloseTo(20 / 63, 9);
    expect(d[2].avg).toBeCloseTo(100 / 300, 9);
    expect(depthLadder([])).toEqual([]);
  });

  it("formats fills, multiples and cents the way World's page does", () => {
    const fill = { id: "x", signature: "x", at: 0, outcome: "no" as const, action: "buy" as const, price: 0.455, contracts: 2.2, usd: 1 };
    expect(tradeLine(fill, { yes: "Up", no: "Down" })).toBe("Bought 2.2 Down");
    expect(tradeLine({ ...fill, contracts: 1234.6, action: "sell" }, { yes: "Up", no: "Down" })).toBe("Sold 1,235 Down");
    expect(multiple(0.63)).toBe("1.59x");
    expect(multiple(0.05)).toBe("20.0x");
    expect(multiple(null)).toBe("—");
    expect(cents(0.045)).toBe("4.5¢");
    expect(cents(0.634)).toBe("63¢");
    expect(cents(null)).toBe("—");
  });

  it("reads rolling round slugs both ways", () => {
    expect(parseRoundSlug("sol-15m")).toEqual({ asset: "SOL", windowMin: 15 });
    expect(parseRoundSlug("BTC-1h")).toEqual({ asset: "BTC", windowMin: 60 });
    expect(parseRoundSlug("eth-60m")).toEqual({ asset: "ETH", windowMin: 60 });
    expect(parseRoundSlug("sol-10m")).toBeNull();
    expect(parseRoundSlug("WXSOL15M-26DEC081400-15")).toBeNull();
    expect(roundSlug("HYPE", 60)).toBe("hype-1h");
    expect(roundSlug("XRP", 5)).toBe("xrp-5m");
  });
});
