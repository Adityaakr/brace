import { describe, expect, it } from "vitest";
import { minSlippageToFill, walkBook } from "./book";
import type { BookLevel } from "./types";

const book = {
  mid: 100,
  bids: [
    [99.95, 5],
    [99.9, 10],
    [99.0, 100],
  ] as BookLevel[],
  asks: [
    [100.05, 5],
    [100.1, 10],
    [101.0, 100],
  ] as BookLevel[],
};

describe("walkBook", () => {
  it("fills a sell across bids with a VWAP and the limit at mid·(1 − cap)", () => {
    const f = walkBook(book, "sell", 10, 50);
    expect(f.complete).toBe(true);
    expect(f.avgPrice).toBeCloseTo((5 * 99.95 + 5 * 99.9) / 10, 9);
    expect(f.limitPrice).toBeCloseTo(99.5, 9);
    expect(f.worstPrice).toBe(99.9);
    expect(f.impact).toBeCloseTo(1 - f.avgPrice / 100, 12);
  });

  it("stops at the slippage cap and reports a partial fill", () => {
    const f = walkBook(book, "buy", 50, 50);
    expect(f.complete).toBe(false);
    expect(f.filled).toBe(15);
  });

  it("empty book → nothing fills", () => {
    const f = walkBook({ mid: null, bids: [], asks: [] }, "sell", 1, 50);
    expect(f.filled).toBe(0);
    expect(f.complete).toBe(false);
    expect(Number.isNaN(f.avgPrice)).toBe(true);
  });
});

describe("minSlippageToFill", () => {
  it("returns the smallest stepped cap that fills fully", () => {
    expect(minSlippageToFill(book, "buy", 5)).toBe(5);
    expect(minSlippageToFill(book, "buy", 15)).toBe(10);
    expect(minSlippageToFill(book, "buy", 50)).toBe(100);
    expect(minSlippageToFill(book, "buy", 50, 50)).toBeNull();
    expect(minSlippageToFill(book, "sell", 1_000)).toBeNull();
  });
});
