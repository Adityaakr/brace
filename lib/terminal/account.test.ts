import { afterEach, describe, expect, it, vi } from "vitest";
import raw from "@/lib/phoenix/__fixtures__/state-cross-sol.json";
import type { RawTraderState } from "@/lib/phoenix/api";
import { parseTraderState } from "@/lib/phoenix/trader";
import type { MarketInfo } from "@/lib/phoenix/markets";
import { accountHandle, nextDelay, parseTerminalAccount, phoenixMessage, retryAfterMs, type MarketSpec } from "./account";
import { seedFromAccount } from "./seed";
import type { Feed } from "./feed";

// One cross-margin SOL long (0.09 SOL @ 67.04), as Phoenix returned it on 2026-12-04, owner anonymised.
const STATE = raw as unknown as RawTraderState;
const OWNER = STATE.authority;
const SOL: MarketSpec = {
  symbol: "SOL",
  baseLotsDecimals: 2,
  tickSize: 1,
  tiers: [{ maxLeverage: 25, maxSizeBase: 1e9, initialMarginRate: 0.04 }],
  maintenanceFactor: 0.5,
  takerFee: 0.00035,
  makerFee: 0,
  maxLeverage: 25,
  isolatedOnly: false,
};
const specs = new Map([["SOL", SOL]]);
const noFeed: () => Feed = () => ({ subscribe: () => () => undefined }) as unknown as Feed;

describe("a small cross SOL long (the position a trader could not find)", () => {
  const a = parseTerminalAccount(STATE, specs, 1);

  it("parses the one position with Phoenix's own numbers", () => {
    expect(a.state).toBe("cold");
    expect(a.account.positions).toHaveLength(1);
    const p = a.account.positions[0]!;
    expect(p).toMatchObject({ symbol: "SOL", side: "long", size: 0.09, entryPrice: 67.04, marginMode: "cross", subaccountIndex: 0 });
    expect(p.markPrice).toBeCloseTo(66.6, 6);
    expect(p.notional).toBeCloseTo(5.994, 6);
    expect(p.unrealizedPnl).toBeCloseTo(-0.0396, 6);
    expect(p.phoenixLiquidationPrice).toBeCloseTo(57.09, 6);
    expect(p.leverage).toBeCloseTo(5.994 / 0.958288, 4);
  });

  it("reads withdrawable straight from Phoenix", () => {
    expect(a.equity).toBeCloseTo(0.958288, 6);
    expect(a.withdrawable).toBeCloseTo(0.718528, 6);
    expect(a.initialMargin).toBeCloseTo(0.23976, 6);
    expect(a.funding).toEqual({});
  });

  it("the server seed agrees with the live read", () => {
    const markets = new Map<string, MarketInfo>([
      ["SOL", { symbol: "SOL", name: "SOL", assetClass: "crypto", status: "active", tiers: SOL.tiers, maintenanceFactor: 0.5, takerFee: 0, makerFee: 0, isolatedOnly: false, baseLotsDecimals: 2 }],
    ]);
    const seed = seedFromAccount(parseTraderState(STATE, markets, { fetchedAt: 5 }));
    expect(seed.withdrawable).toBeCloseTo(a.withdrawable, 6);
    expect(seed.equity).toBeCloseTo(a.equity, 6);
    expect(seed.unrealizedPnl).toBeCloseTo(-0.0396, 6);
    expect(seed.account.positions).toHaveLength(1);
    expect(seed.fetchedAt).toBe(5);
  });

  it("the seed takes Phoenix's withdrawable when it sits below equity − initial margin", () => {
    // Phoenix withdraws against collateral for withdrawals (no unrealized gains, haircut spot), so a big account can differ by thousands.
    const markets = new Map<string, MarketInfo>([
      ["SOL", { symbol: "SOL", name: "SOL", assetClass: "crypto", status: "active", tiers: SOL.tiers, maintenanceFactor: 0.5, takerFee: 0, makerFee: 0, isolatedOnly: false, baseLotsDecimals: 2 }],
    ]);
    const raw = structuredClone(STATE) as unknown as { snapshot: { subaccounts: { margin: { withdrawableQuoteCollateral: { value: string; decimals: number; ui: string } } }[] } };
    raw.snapshot.subaccounts[0]!.margin.withdrawableQuoteCollateral = { value: "500000", decimals: 6, ui: "0.500000" };
    const state = raw as unknown as typeof STATE;
    const seed = seedFromAccount(parseTraderState(state, markets, { fetchedAt: 5 }));
    expect(seed.withdrawable).toBeCloseTo(0.5, 6);
    expect(seed.withdrawable).toBeCloseTo(parseTerminalAccount(state, specs, 5).withdrawable, 6);
  });

  it("sums settled funding per position, positive = received", () => {
    const withFunding = structuredClone(raw) as unknown as RawTraderState;
    (withFunding.snapshot.subaccounts[0]!.positions![0] as unknown as Record<string, string>).accumulatedFundingQuoteLots = "-12345";
    expect(parseTerminalAccount(withFunding, specs).funding).toEqual({ "SOL:0": -0.012345 });
  });
});

describe("throttled reads", () => {
  it("never shows a bare status code", () => {
    expect(phoenixMessage(429)).toMatch(/rate-limiting/);
    expect(phoenixMessage(503)).toMatch(/retrying/);
    expect(phoenixMessage(null)).toMatch(/retrying/);
    expect(phoenixMessage(429)).not.toMatch(/429/);
  });

  it("parses Retry-After as seconds or a date", () => {
    expect(retryAfterMs("7")).toBe(7000);
    expect(retryAfterMs(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(retryAfterMs(null)).toBeNull();
    expect(retryAfterMs("soon")).toBeNull();
  });

  it("backs off exponentially, honours Retry-After, and caps", () => {
    expect(nextDelay(1, null)).toBe(2000);
    expect(nextDelay(2, null)).toBe(4000);
    expect(nextDelay(10, null)).toBe(20_000);
    expect(nextDelay(1, 9000)).toBe(9000);
    expect(nextDelay(1, 600_000)).toBe(60_000);
  });
});

describe("accountHandle", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("paints a seed at once and keeps it through a 429, then recovers after Retry-After", async () => {
    vi.useFakeTimers();
    const seed = parseTerminalAccount(STATE, specs, Date.now());
    const calls: number[] = [];
    const responses = [
      new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { "retry-after": "5" } }),
      new Response(JSON.stringify(STATE), { status: 200 }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls.push(Date.now());
        return responses.shift()!;
      }),
    );
    const h = accountHandle(OWNER, specs, { seed, readNow: true, feed: noFeed });
    expect(h.status.get().phase).toBe("ready");
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    const s1 = h.status.get();
    expect(s1.phase).toBe("error");
    if (s1.phase === "error") {
      expect(s1.message).toMatch(/rate-limiting/);
      expect(s1.last?.withdrawable).toBeCloseTo(0.718528, 6);
    }
    // A nudge inside the backoff does not read again.
    h.refresh();
    await vi.advanceTimersByTimeAsync(4000);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls).toHaveLength(2);
    expect(calls[1]! - calls[0]!).toBeGreaterThanOrEqual(5000);
    expect(h.status.get().phase).toBe("ready");
    stop();
  });

  it("treats a 200 {error:rate_limited} body as a throttle, not an account", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "rate_limited" }), { status: 200 })));
    const h = accountHandle(OWNER, specs, { feed: noFeed });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    const s = h.status.get();
    expect(s.phase).toBe("error");
    if (s.phase === "error") expect(s.message).toMatch(/rate-limiting/);
    stop();
  });

  it("with a fresh seed and no readNow, waits for the poll instead of reading twice", async () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => new Response(JSON.stringify(STATE), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const h = accountHandle(OWNER, specs, { seed: parseTerminalAccount(STATE, specs, Date.now()), feed: noFeed });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(f).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(f).toHaveBeenCalledTimes(1);
    stop();
  });
});
