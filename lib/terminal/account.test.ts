import { afterEach, describe, expect, it, vi } from "vitest";
import raw from "@/lib/phoenix/__fixtures__/state-cross-sol.json";
import type { RawTraderState } from "@/lib/phoenix/api";
import { parseTraderState } from "@/lib/phoenix/trader";
import type { MarketInfo } from "@/lib/phoenix/markets";
import { accountHandle, isTraderState, nextDelay, parseTerminalAccount, phoenixMessage, READ_TIMEOUT_MS, RESTORED_MESSAGE, retryAfterMs, SERVER_COPY_MESSAGE, type MarketSpec } from "./account";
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

/*
 * The ways a position used to go missing from the portfolio, each as a test:
 * a hung read, a blocked browser, a reload while Phoenix is throttled, a
 * changed answer, a market opened after the page loaded.
 */
describe("accountHandle never hides a position", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const ok = () => new Response(JSON.stringify(STATE), { status: 200 });

  it("abandons a read that never answers, then reads again", async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls++;
        if (calls === 1) {
          // Hangs until aborted.
          return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
        }
        return ok();
      }),
    );
    const h = accountHandle(OWNER, specs, { feed: noFeed });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS + 10);
    expect(h.status.get().phase).toBe("error");
    await vi.advanceTimersByTimeAsync(2_100);
    expect(calls).toBe(2);
    expect(h.status.get().phase).toBe("ready");
    stop();
  });

  it("asks the second source when the browser read fails and shows its fresh copy", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const fallback = vi.fn(async () => ({ state: STATE, fetchedAt: Date.now(), stale: false }));
    const persist = vi.fn();
    const h = accountHandle(OWNER, specs, { feed: noFeed, fallback, persist });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fallback).toHaveBeenCalledTimes(1);
    const s = h.status.get();
    expect(s.phase).toBe("ready");
    if (s.phase === "ready") expect(s.data.account.positions[0]?.symbol).toBe("SOL");
    expect(persist).toHaveBeenCalledTimes(1);
    stop();
  });

  it("labels the server's older copy as such, with its real read time, and does not keep it as a good read", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    const at = Date.now() - 90_000;
    const persist = vi.fn();
    const h = accountHandle(OWNER, specs, { feed: noFeed, persist, fallback: async () => ({ state: STATE, fetchedAt: at, stale: true }) });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    const s = h.status.get();
    expect(s.phase).toBe("error");
    if (s.phase === "error") {
      expect(s.message).toBe(SERVER_COPY_MESSAGE);
      expect(s.last?.fetchedAt).toBe(at);
      expect(s.last?.account.positions).toHaveLength(1);
    }
    expect(persist).not.toHaveBeenCalled();
    stop();
  });

  it("says Phoenix failed, keeping the last good account, when the second source has nothing either", async () => {
    vi.useFakeTimers();
    const responses = [ok(), new Response("{}", { status: 500 })];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift() ?? new Response("{}", { status: 500 })));
    const h = accountHandle(OWNER, specs, { feed: noFeed, fallback: async () => null });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.status.get().phase).toBe("ready");
    h.refresh();
    await vi.advanceTimersByTimeAsync(1_600);
    const s = h.status.get();
    expect(s.phase).toBe("error");
    if (s.phase === "error") {
      expect(s.message).toMatch(/having trouble/);
      expect(s.last?.account.positions).toHaveLength(1);
    }
    stop();
  });

  it("paints the copy saved on this device while the first read is in flight", async () => {
    vi.useFakeTimers();
    let answer: (r: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (answer = r))));
    const saved = parseTerminalAccount(STATE, specs, Date.now() - 3_600_000);
    const h = accountHandle(OWNER, specs, { feed: noFeed, restore: () => saved });
    // Creating the handle shows nothing saved (the server rendered "loading"; hydration must match).
    expect(h.status.get().phase).toBe("loading");
    const stop = h.start();
    const s = h.status.get();
    expect(s.phase).toBe("error");
    if (s.phase === "error") {
      expect(s.message).toBe(RESTORED_MESSAGE);
      expect(s.last).toBe(saved);
    }
    answer(ok());
    await vi.advanceTimersByTimeAsync(0);
    expect(h.status.get().phase).toBe("ready");
    stop();
  });

  it("never paints another wallet's saved copy", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    const other = { ...parseTerminalAccount(STATE, specs, 1), authority: "Other1111111111111111111111111111111111111" };
    const h = accountHandle(OWNER, specs, { feed: noFeed, restore: () => other });
    const stop = h.start();
    expect(h.status.get().phase).toBe("loading");
    stop();
  });

  it("treats a 200 that is not this owner's trader state as a failed read, not an empty account", async () => {
    vi.useFakeTimers();
    const responses = [ok(), new Response(JSON.stringify({ authority: OWNER }), { status: 200 }), new Response(JSON.stringify({ ...STATE, authority: "Someone" }), { status: 200 })];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const h = accountHandle(OWNER, specs, { feed: noFeed });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    h.refresh();
    await vi.advanceTimersByTimeAsync(1_600);
    let s = h.status.get();
    expect(s.phase).toBe("error");
    if (s.phase === "error") expect(s.last?.account.positions).toHaveLength(1);
    h.retry();
    await vi.advanceTimersByTimeAsync(1_600);
    s = h.status.get();
    expect(s.phase).toBe("error");
    if (s.phase === "error") expect(s.last?.account.positions).toHaveLength(1);
    stop();
  });

  it("Retry reads at once inside a long Retry-After backoff", async () => {
    vi.useFakeTimers();
    const calls: number[] = [];
    const responses = [new Response("{}", { status: 429, headers: { "retry-after": "30" } }), ok()];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls.push(Date.now());
        return responses.shift()!;
      }),
    );
    const h = accountHandle(OWNER, specs, { feed: noFeed });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.status.get().phase).toBe("error");
    h.refresh();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toHaveLength(1);
    h.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(h.status.get().phase).toBe("ready");
    stop();
  });

  it("re-prices the last read when a market's spec arrives later", async () => {
    vi.useFakeTimers();
    // An answer without quote lots, so without SOL's lot size the parser has only raw lots to go on.
    const bare = structuredClone(STATE);
    for (const sub of bare.snapshot.subaccounts) for (const r of sub.positions ?? []) delete r.virtualQuotePositionLots;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(bare), { status: 200 })));
    const some = new Map<string, MarketSpec>();
    const h = accountHandle(OWNER, some, { feed: noFeed });
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    let s = h.status.get();
    // Without SOL's lot size the size is not in SOL: the card waits for the spec.
    expect(s.phase).toBe("ready");
    if (s.phase === "ready") expect(s.data.account.positions[0]!.size).not.toBeCloseTo(0.09, 6);
    some.set("SOL", SOL);
    h.reparse();
    s = h.status.get();
    expect(s.phase).toBe("ready");
    if (s.phase === "ready") expect(s.data.account.positions[0]!.size).toBeCloseTo(0.09, 6);
    stop();
  });

  it("starts a seed the server served from its stale cache as a labelled copy, then reads", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    const base = parseTerminalAccount(STATE, specs, Date.now() - 120_000);
    const seed = { ...base, account: { ...base.account, stale: true } };
    const h = accountHandle(OWNER, specs, { seed, feed: noFeed });
    const first = h.status.get();
    expect(first.phase).toBe("error");
    if (first.phase === "error") expect(first.last).toBe(seed);
    const stop = h.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.status.get().phase).toBe("ready");
    stop();
  });

  it("recognises a trader state only for its own owner", () => {
    expect(isTraderState(STATE, OWNER)).toBe(true);
    expect(isTraderState({ ...STATE, snapshot: { subaccounts: "x" } }, OWNER)).toBe(false);
    expect(isTraderState({ authority: OWNER }, OWNER)).toBe(false);
    expect(isTraderState(null, OWNER)).toBe(false);
    expect(isTraderState(STATE, "Someone")).toBe(false);
  });
});

