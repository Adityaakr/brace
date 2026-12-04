import { afterEach, describe, expect, it, vi } from "vitest";
import candles from "./__fixtures__/candles-SOL-1m.json";
import fills from "./__fixtures__/fills-SOL.json";
import { getCandles, parseCandles, parseFills, TIMEFRAME_MS } from "./marketdata";

describe("candles", () => {
  it("parses Phoenix candles_v2 bars: trade and mark OHLC, oldest first", () => {
    const bars = parseCandles(candles.bars as never);
    expect(bars.length).toBe(candles.bars.length);
    for (let i = 1; i < bars.length; i++) expect(bars[i]!.t - bars[i - 1]!.t).toBe(TIMEFRAME_MS["1m"]);
    for (const b of bars) {
      expect(b.h).toBeGreaterThanOrEqual(Math.max(b.o, b.c));
      expect(b.l).toBeLessThanOrEqual(Math.min(b.o, b.c));
      expect(b.markH).toBeGreaterThanOrEqual(b.markL);
    }
    expect(bars[0]!.markC).toBe(candles.bars[0]!.markClose);
  });

  it("falls back across trade and mark prices and drops unusable bars", () => {
    const out = parseCandles([
      { time: 2, markClose: 10 },
      { time: 1, close: 9, high: 9.5, low: 8.5 },
      { time: 3 },
      { time: Number.NaN, close: 1 },
    ] as never);
    expect(out.map((b) => b.t)).toEqual([1, 2]);
    expect(out[1]!.c).toBe(10);
    expect(out[0]!.markC).toBe(9);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("aligns open-ended windows so repeated requests share one upstream call", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain("/v1/candles_v2/SOL?timeframe=1m");
      return new Response(JSON.stringify(candles), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const now = Date.UTC(2026, 11, 4, 5, 0, 1);
    const a = await getCandles("sol", { timeframe: "1m", limit: 5 }, now);
    const b = await getCandles("SOL", { timeframe: "1m", limit: 5 }, now + 2_000);
    expect(a).toBe(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("trades", () => {
  it("parses fills: taker side from the base sign, newest first", () => {
    const t = parseFills(fills.data as never);
    expect(t.length).toBe(fills.data.length);
    for (let i = 1; i < t.length; i++) expect(t[i - 1]!.at).toBeGreaterThanOrEqual(t[i]!.at);
    const raw = fills.data[0]!;
    expect(t[0]!.side).toBe(Number(raw.baseQty) > 0 ? "buy" : "sell");
    expect(t[0]!.size).toBeCloseTo(Math.abs(Number(raw.baseQty)), 9);
    expect(t[0]!.notional).toBeCloseTo(Math.abs(Number(raw.quoteQty)), 6);
  });

  it("drops malformed fills", () => {
    expect(parseFills([{ baseQty: "0", quoteQty: "0", price: "1", timestamp: "2026-12-04T00:00:00Z", transactionSignature: "x" }])).toEqual([]);
    expect(parseFills([{ baseQty: "1", quoteQty: "1", price: "nope", timestamp: "2026-12-04T00:00:00Z", transactionSignature: "x" }])).toEqual([]);
  });
});
