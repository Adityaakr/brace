import { describe, expect, it, vi } from "vitest";
import raw from "@/lib/phoenix/__fixtures__/state-cross-sol.json";
import { FRESH_MS, MAX_STALE_MS, traderStateCache } from "./traderState";

const STATE = raw as unknown as { authority: string };
const OWNER = STATE.authority;

describe("Brace's server copy of a wallet's trader state", () => {
  it("reads Phoenix once for many requests inside the fresh window", async () => {
    let now = 1_000_000;
    const f = vi.fn(async () => STATE);
    const c = traderStateCache(f, () => now);
    const [a, b] = await Promise.all([c.read(OWNER), c.read(OWNER)]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ state: STATE, fetchedAt: 1_000_000, stale: false });
    expect(b).toEqual(a);
    now += FRESH_MS - 1;
    await c.read(OWNER);
    expect(f).toHaveBeenCalledTimes(1);
    now += 2;
    await c.read(OWNER);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("serves the last good copy, flagged stale with its real time, while Phoenix fails", async () => {
    let now = 1_000_000;
    let fail = false;
    const c = traderStateCache(
      async () => {
        if (fail) throw new Error("429");
        return STATE;
      },
      () => now,
    );
    await c.read(OWNER);
    fail = true;
    now += 60_000;
    expect(await c.read(OWNER)).toEqual({ state: STATE, fetchedAt: 1_000_000, stale: true });
    now = 1_000_000 + MAX_STALE_MS + 1;
    expect(await c.read(OWNER)).toBeNull();
  });

  it("never caches an answer that is not this owner's trader state", async () => {
    const c = traderStateCache(async () => ({ error: "rate_limited" }), () => 1);
    expect(await c.read(OWNER)).toBeNull();
    const d = traderStateCache(async () => ({ ...STATE, authority: "Someone" }), () => 1);
    expect(await d.read(OWNER)).toBeNull();
  });
});
