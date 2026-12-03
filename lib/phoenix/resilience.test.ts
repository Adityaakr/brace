/**
 * Jobs-report traffic vs. a rate-limiting Phoenix: wallets fall back to a
 * recent copy, markets to the last good list or the bundled snapshot.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { maintenanceRateFor } from "@/lib/odds";
import { HttpError } from "@/lib/receipts/io";
import { memoByKey } from "./cache";
import { clearMarketsCache, getMarkets, snapshotMarkets } from "./markets";
import { isTransient } from "./trader";

describe("per-wallet cache under upstream errors", () => {
  function setup() {
    let t = 0;
    let fail: unknown = null;
    let calls = 0;
    const m = memoByKey(
      async (k) => {
        calls++;
        if (fail) throw fail;
        return { k, at: t, stale: false };
      },
      15_000,
      10,
      () => t,
      { staleOnError: isTransient, maxStaleMs: 300_000, markStale: (v) => ({ ...v, stale: true }) },
    );
    return { m, set: (ms: number) => (t = ms), failWith: (e: unknown) => (fail = e), calls: () => calls };
  }

  it("serves a recent copy, flagged stale, when Phoenix returns 429", async () => {
    const s = setup();
    await s.m.get("w");
    s.set(20_000);
    s.failWith(new HttpError("u", 429, ""));
    expect(await s.m.get("w")).toEqual({ k: "w", at: 0, stale: true });
  });

  it("errors once the copy is older than the stale limit", async () => {
    const s = setup();
    await s.m.get("w");
    s.set(301_000);
    s.failWith(new HttpError("u", 503, ""));
    await expect(s.m.get("w")).rejects.toThrow();
  });

  it("does not mask non-transient errors or wallets never loaded", async () => {
    const s = setup();
    await s.m.get("w");
    s.set(20_000);
    s.failWith(new HttpError("u", 404, ""));
    await expect(s.m.get("w")).rejects.toThrow();
    s.failWith(new HttpError("u", 429, ""));
    await expect(s.m.get("other")).rejects.toThrow();
  });

  it("coalesces concurrent loads into one upstream call", async () => {
    const s = setup();
    await Promise.all(Array.from({ length: 50 }, () => s.m.get("w")));
    expect(s.calls()).toBe(1);
  });

  it("classifies transient errors", () => {
    for (const st of [408, 425, 429, 500, 502, 503, 504]) expect(isTransient(new HttpError("u", st, ""))).toBe(true);
    for (const st of [400, 404]) expect(isTransient(new HttpError("u", st, ""))).toBe(false);
    expect(isTransient(new TypeError("fetch failed"))).toBe(true);
    expect(isTransient(new SyntaxError("bad json"))).toBe(false);
  });
});

describe("markets fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearMarketsCache();
  });

  it("bundled snapshot covers Phoenix's markets with real tiers", async () => {
    const snap = await snapshotMarkets();
    expect(snap.size).toBeGreaterThanOrEqual(100);
    const sol = snap.get("SOL")!;
    expect(maintenanceRateFor(sol, 1_000)).toBeCloseTo(0.02, 6);
    expect(snap.get("BTC")).toBeDefined();
  });

  it("a cold instance answers from the snapshot when Phoenix fails, then cools down", async () => {
    const fetchMock = vi.fn(async () => new Response("busy", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    clearMarketsCache();
    const m = await getMarkets();
    expect(m.get("SOL")).toBeDefined();
    const after = fetchMock.mock.calls.length;
    expect(after).toBeGreaterThan(0);
    await getMarkets();
    await getMarkets();
    expect(fetchMock.mock.calls.length).toBe(after); // cooldown: no new upstream calls
  }, 15_000);
});
