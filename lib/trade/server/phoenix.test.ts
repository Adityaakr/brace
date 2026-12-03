import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readTradeConfig } from "../config";
import { orderbook, resetBooks, STALE_BOOK_MS } from "./phoenix";

const config = readTradeConfig({});
const ok = () => new Response(JSON.stringify({ bids: [[99, 1], [0, 1]], asks: [[101, 2]] }), { status: 200 });
const limited = (retryAfter?: string) =>
  new Response('{"error":"rate_limited"}', { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} });
const noSleep = vi.fn(async () => undefined);

describe("orderbook", () => {
  beforeEach(() => {
    resetBooks();
    noSleep.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it("parses, drops empty levels, and caches for concurrent callers", async () => {
    const f = vi.fn(async () => ok());
    const m = { calls: 0 };
    const [a, b] = await Promise.all([orderbook(config, "SOL", m, f, noSleep), orderbook(config, "SOL", m, f, noSleep)]);
    expect(a).toBe(b);
    expect(a.bids).toEqual([[99, 1]]);
    expect(a.mid).toBe(100);
    expect(f).toHaveBeenCalledTimes(1);
    expect(m.calls).toBe(1);
  });

  it("retries 429 honouring Retry-After, then succeeds", async () => {
    const f = vi.fn().mockResolvedValueOnce(limited("1")).mockResolvedValueOnce(limited()).mockResolvedValueOnce(ok());
    const m = { calls: 0 };
    const b = await orderbook(config, "SOL", m, f, noSleep);
    expect(b.mid).toBe(100);
    expect(m.calls).toBe(3);
    expect(noSleep.mock.calls.map((c) => (c as unknown[])[0])).toEqual([1000, 500]);
  });

  it("does not retry a 4xx that is not 429", async () => {
    const f = vi.fn(async () => new Response("nope", { status: 404 }));
    await expect(orderbook(config, "NOPE", undefined, f, noSleep)).rejects.toThrow(/HTTP 404/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("serves the last good book while rate-limited, but not once it is too old", async () => {
    await orderbook(config, "SOL", undefined, vi.fn(async () => ok()), noSleep);
    vi.setSystemTime(1_000_000 + 5_000);
    const stale = await orderbook(config, "SOL", undefined, vi.fn(async () => limited()), noSleep);
    expect(stale.asOf).toBe(1_000_000);
    vi.setSystemTime(1_000_000 + STALE_BOOK_MS + 2_000);
    await expect(orderbook(config, "SOL", undefined, vi.fn(async () => limited()), noSleep)).rejects.toThrow(/HTTP 429/);
  });

  it("retries network errors", async () => {
    const f = vi.fn().mockRejectedValueOnce(new Error("ECONNRESET")).mockResolvedValueOnce(ok());
    expect((await orderbook(config, "SOL", undefined, f, noSleep)).mid).toBe(100);
  });
});
