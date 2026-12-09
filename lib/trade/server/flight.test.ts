import { afterEach, describe, expect, it, vi } from "vitest";
import { flight } from "@ellipsis-labs/rise";
import { readTradeConfig, type TradeConfig } from "../config";
import fixture from "./__fixtures__/builder-state.json";
import { builderStatus, effectiveTradeConfig, judgeBuilder, resetBuilderCache } from "./flight";
import type { RpcClient } from "./rpc";

/*
 * Flight attribution switches on from BRACE_BUILDER_AUTHORITY alone, so these
 * check the on-chain gate in front of it against a real BuilderState account
 * (mainnet, a live builder at 10 bps; lib/trade/server/__fixtures__).
 */

const AUTHORITY = "4Qdy53DfKVqCwNroCvYNDMz1Ko7cr36PMSHzjvMfXg71";
const ACCOUNT = "ReR7Qh9Brx9cxjXYQy9bQUvHKRdNrXd4oY42gen4pFG";

const cfg = (env: Record<string, string> = {}): TradeConfig => readTradeConfig({ BRACE_BUILDER_AUTHORITY: AUTHORITY, BRACE_BUILDER_FEE_BPS: "3", ...env });
const value = (patch?: (b: Buffer) => void, owner = fixture.owner) => {
  const b = Buffer.from(fixture.data[0]!, "base64");
  patch?.(b);
  return { owner, data: [b.toString("base64"), "base64"] as [string, string] };
};

function rpcWith(answer: () => unknown): RpcClient & { calls: number } {
  const r = {
    calls: 0,
    call: vi.fn(async () => {
      r.calls++;
      return answer();
    }),
  };
  return r as unknown as RpcClient & { calls: number };
}

afterEach(() => resetBuilderCache());

describe("judgeBuilder", () => {
  it("a registered, active builder whose fee collector matches is live, at its on-chain fee", async () => {
    const s = await judgeBuilder(cfg(), ACCOUNT, value());
    expect(s).toMatchObject({ authority: AUTHORITY, live: true, feeBps: 10, reason: null });
  });

  it("no account: not registered, so not routed", async () => {
    expect(await judgeBuilder(cfg(), ACCOUNT, null)).toMatchObject({ live: false, reason: "not registered as a Flight builder" });
  });

  it("an account another program owns is refused", async () => {
    expect(await judgeBuilder(cfg(), ACCOUNT, value(undefined, "11111111111111111111111111111111"))).toMatchObject({ live: false });
  });

  it("an inactive builder is not routed", async () => {
    const s = await judgeBuilder(cfg(), ACCOUNT, value((b) => b.writeBigUInt64LE(0n, 72)));
    expect(s).toMatchObject({ live: false, reason: "builder is registered but not active" });
  });

  it("a fee collector other than the one the configured indexes derive is refused, with both addresses", async () => {
    const s = await judgeBuilder(cfg({ BRACE_BUILDER_SUBACCOUNT_INDEX: "1" }), ACCOUNT, value());
    expect(s.live).toBe(false);
    expect(s.reason).toMatch(/fee collector BHHeJZsLU2bChrnWNQyZjQYTUKfWWPUyndrboyQKnFPv is not the trader/);
  });

  it("caps a fee above Flight's 10 bps", async () => {
    const s = await judgeBuilder(cfg(), ACCOUNT, value((b) => b.writeBigUInt64LE(50n, 80)));
    expect(s.feeBps).toBe(10);
  });

  it("the fixture is the BuilderState PDA of its authority", async () => {
    expect(await flight.getFlightBuilderStateAddress(AUTHORITY as never, "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih" as never)).toBe(ACCOUNT);
  });
});

describe("effectiveTradeConfig", () => {
  it("no builder configured: the config as is, and no RPC call", async () => {
    const rpc = rpcWith(() => ({ value: null }));
    const c = readTradeConfig({});
    expect(await effectiveTradeConfig(c, rpc)).toBe(c);
    expect(rpc.calls).toBe(0);
  });

  it("a live builder routes at the chain's fee, not BRACE_BUILDER_FEE_BPS", async () => {
    const rpc = rpcWith(() => ({ value: value() }));
    const c = await effectiveTradeConfig(cfg(), rpc);
    expect(c.builderAuthority).toBe(AUTHORITY);
    expect(c.builderFeeBps).toBe(10);
  });

  it("an unregistered builder falls back to native orders with no fee", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rpc = rpcWith(() => ({ value: null }));
    const c = await effectiveTradeConfig(cfg(), rpc);
    expect(c.builderAuthority).toBeNull();
    expect(c.builderFeeBps).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("not registered as a Flight builder"));
    warn.mockRestore();
  });

  it("an RPC failure builds without Flight rather than failing the order", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rpc = rpcWith(() => {
      throw new Error("rpc down");
    });
    const c = await effectiveTradeConfig(cfg(), rpc);
    expect(c.builderAuthority).toBeNull();
    warn.mockRestore();
  });

  it("reads the builder account once per 10 minutes, shared by concurrent builds", async () => {
    const rpc = rpcWith(() => ({ value: value() }));
    const c = cfg();
    await Promise.all([effectiveTradeConfig(c, rpc), effectiveTradeConfig(c, rpc), effectiveTradeConfig(c, rpc)]);
    await effectiveTradeConfig(c, rpc);
    expect(rpc.calls).toBe(1);
    const later = builderStatus(c, rpc, Date.now() + 11 * 60_000);
    await later;
    expect(rpc.calls).toBe(2);
  });
});
