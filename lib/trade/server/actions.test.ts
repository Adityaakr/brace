import { describe, expect, it, vi } from "vitest";
import { AccountRole } from "@solana/kit";
import { readTradeConfig } from "../config";
import { CU_LIMIT, checkTriggers, fromApiInstruction, planFor, toLotString, triggerPair } from "./actions";
import { TradeError } from "./errors";
import { parseBuildRequest } from "./validate";

const A = "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";

describe("position triggers", () => {
  it("puts TP above and SL below for a long, mirrored for a short, with an execution limit", () => {
    expect(triggerPair("long", 80, 60)).toEqual({
      greaterTrigger: { side: "sell", triggerPrice: 80, executionPrice: 79.2 },
      lessTrigger: { side: "sell", triggerPrice: 60, executionPrice: 59.4 },
    });
    expect(triggerPair("short", 60, 80)).toEqual({
      greaterTrigger: { side: "buy", triggerPrice: 80, executionPrice: 80.8 },
      lessTrigger: { side: "buy", triggerPrice: 60, executionPrice: 60.6 },
    });
    expect(triggerPair("long", null, 60).greaterTrigger).toBeNull();
  });

  it("refuses triggers on the wrong side of the price, in words", () => {
    expect(() => checkTriggers("long", 70, 65, null)).toThrow(/above/);
    expect(() => checkTriggers("long", 70, null, 75)).toThrow(/below/);
    expect(() => checkTriggers("short", 70, 75, null)).toThrow(/below/);
    expect(() => checkTriggers("short", 70, null, 65)).toThrow(/above/);
    expect(() => checkTriggers("long", 70, 80, 60)).not.toThrow();
  });
});

describe("lots", () => {
  it("floors to lot precision", () => {
    expect(toLotString(1.239, 2)).toBe("1.23");
    expect(toLotString(0.004, 2)).toBe("0.00");
    expect(toLotString(3, 0)).toBe("3");
  });
});

describe("Phoenix API instructions", () => {
  it("map keys to kit account roles", () => {
    const ix = fromApiInstruction({
      programId: "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
      data: [1, 2, 3],
      keys: [
        { pubkey: A, isSigner: true, isWritable: true },
        { pubkey: "EzkM8YbCkBLaCqX2cdxtMyxfTLpKui3mWQWnhe5w2P4Z", isSigner: true, isWritable: false },
        { pubkey: "11111111111111111111111111111111", isSigner: false, isWritable: false },
        { pubkey: "6UCimUpRW2CGh3ESJm3S59c4WcCaVLYcpPPbbrfX2nzr", isSigner: false, isWritable: true },
      ],
    });
    expect(ix.accounts!.map((a) => a.role)).toEqual([
      AccountRole.WRITABLE_SIGNER,
      AccountRole.READONLY_SIGNER,
      AccountRole.READONLY,
      AccountRole.WRITABLE,
    ]);
    expect([...ix.data!]).toEqual([1, 2, 3]);
  });

  it("activation asks Phoenix for its onboarding instructions and routes the signature back through Phoenix", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(
        JSON.stringify({
          includeRegisterTrader: true,
          instructions: [
            { programId: "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih", data: [9], keys: [{ pubkey: A, isSigner: true, isWritable: true }] },
          ],
        }),
      );
    }) as unknown as typeof fetch;
    const p = await planFor(
      { action: "activate", authority: A },
      { authority: A, config: readTradeConfig({}), px: null as never, phx: { calls: 0 }, routed: false, fetchImpl },
    );
    expect(calls[0].url).toMatch(/\/v1\/exchange\/build-register-ixs$/);
    expect(calls[0].body).toEqual({ traderAuthority: A, txFeePayer: A });
    expect(p.relay).toBe("phoenix-onboard");
    expect(p.cuLimit).toBe(CU_LIMIT.activate);
    expect(p.summary).toMatch(/Create and activate/);
  });

  it("activation explains a refusal", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: "gated" }), { status: 403 })) as unknown as typeof fetch;
    await expect(
      planFor(
        { action: "activate", authority: A },
        { authority: A, config: readTradeConfig({}), px: null as never, phx: { calls: 0 }, routed: false, fetchImpl },
      ),
    ).rejects.toBeInstanceOf(TradeError);
  });
});

describe("transfer between subaccounts", () => {
  // Before Dec 8 2026 this went through buildTransferCollateralFlow with
  // `client.ixs`, which has no `.addresses`: every transfer threw before it
  // was simulated (scripts/onchain-phoenix-sim.ts, check P7).
  it("builds one TransferCollateral with the client's own builder, in USDC atoms", async () => {
    const seen: unknown[] = [];
    const ix = { programAddress: "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih", data: new Uint8Array([1]) };
    const px = {
      snapshot: Promise.resolve({}),
      snapshotAt: Date.now(),
      client: { ixs: { buildTransferCollateral: async (p: unknown) => (seen.push(p), ix) } },
    };
    const ctx = { authority: A, config: readTradeConfig({}), px: px as never, phx: { calls: 0 }, routed: false };
    const into = await planFor({ action: "transfer", authority: A, fromSubaccount: 0, toSubaccount: 2, amount: 12.5 }, ctx);
    expect(seen[0]).toEqual({ authority: A, traderPdaIndex: 0, srcSubaccountIndex: 0, dstSubaccountIndex: 2, amount: BigInt(12_500_000) });
    expect(into.ixs).toEqual([ix]);
    expect(into.cuLimit).toBe(CU_LIMIT.transfer);
    expect(into.summary).toMatch(/12\.50 USDC from cross into isolated subaccount 2/);
    const back = await planFor({ action: "transfer", authority: A, fromSubaccount: 2, toSubaccount: 0, amount: 1 }, ctx);
    expect(back.summary).toMatch(/subaccount 2 back to cross/);
  });
});

describe("parseBuildRequest for terminal actions", () => {
  const base = { action: "order", authority: A, symbol: "SOL", side: "buy", size: 1, subaccountIndex: 0, slippageBps: 50, reduceOnly: false };
  it("accepts limit orders with post-only and triggers", () => {
    expect(parseBuildRequest({ ...base, orderType: "limit", price: 60, postOnly: true, takeProfit: 80, stopLoss: 55 })).toEqual({
      ...base,
      orderType: "limit",
      price: 60,
      postOnly: true,
      takeProfit: 80,
      stopLoss: 55,
    });
    expect(parseBuildRequest({ ...base, orderType: "limit" })).toMatch(/price/);
    expect(parseBuildRequest({ ...base, orderType: "stop" })).toMatch(/orderType/);
    expect(parseBuildRequest({ ...base, takeProfit: -1 })).toMatch(/takeProfit/);
  });
  it("accepts isolated entries", () => {
    expect(parseBuildRequest({ ...base, isolatedCollateral: 25 })).toMatchObject({ isolatedCollateral: 25 });
    expect(parseBuildRequest({ ...base, isolatedCollateral: 0 })).toMatch(/isolatedCollateral/);
  });
  it("accepts cancels, triggers, deposits, withdrawals and activation", () => {
    expect(parseBuildRequest({ action: "cancel", authority: A, symbol: "SOL", subaccountIndex: 0, orders: "all" })).toMatchObject({ orders: "all" });
    expect(
      parseBuildRequest({ action: "cancel", authority: A, symbol: "SOL", subaccountIndex: 0, orders: [{ priceInTicks: "6750", orderSequenceNumber: "12" }] }),
    ).toMatchObject({ orders: [{ priceInTicks: "6750" }] });
    expect(parseBuildRequest({ action: "cancel", authority: A, symbol: "SOL", subaccountIndex: 0, orders: [{ priceInTicks: 1 }] })).toMatch(/priceInTicks/);
    expect(parseBuildRequest({ action: "tpsl", authority: A, symbol: "SOL", subaccountIndex: 0, positionSide: "long", takeProfit: 80 })).toMatchObject({
      takeProfit: 80,
      stopLoss: null,
    });
    expect(parseBuildRequest({ action: "tpsl", authority: A, symbol: "SOL", subaccountIndex: 0, positionSide: "long" })).toMatch(/takeProfit/);
    expect(parseBuildRequest({ action: "deposit", authority: A, amount: 100 })).toEqual({ action: "deposit", authority: A, amount: 100 });
    expect(parseBuildRequest({ action: "withdraw", authority: A, amount: -1 })).toMatch(/amount/);
    expect(parseBuildRequest({ action: "activate", authority: A })).toEqual({ action: "activate", authority: A });
    expect(parseBuildRequest({ ...base, symbol: "SOL;drop" })).toMatch(/symbol/);
  });
});

describe("Flight builder tag on order plans", () => {
  const BUILDER = "4Qdy53DfKVqCwNroCvYNDMz1Ko7cr36PMSHzjvMfXg71";
  const market = { symbol: "SOL", marketStatus: "active", baseLotsDecimals: 2, tickSize: 1000, takerFee: 0.0005, makerFee: 0.0001, marketPubkey: "M" };
  const ix = { programAddress: "F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W", data: new Uint8Array([1]) };
  const px = {
    snapshot: Promise.resolve({ markets: [market] }),
    snapshotAt: Date.now(),
    client: {
      ixs: { buildPlaceLimitOrder: async () => ix, buildPlacePostOnlyOrder: async () => ix },
      orderPackets: { buildLimitOrderPacket: async () => ({}) },
    },
  };
  const book = { bids: [[99, 10]], asks: [[101, 10]] };
  const ctx = () => ({ authority: A, config: readTradeConfig({ BRACE_BUILDER_AUTHORITY: BUILDER, BRACE_BUILDER_FEE_BPS: "5" }), px: px as never, phx: { calls: 0 }, routed: true });
  const limit = { action: "order", authority: A, symbol: "SOL", side: "buy", size: 2, subaccountIndex: 0, slippageBps: 50, reduceOnly: false, orderType: "limit", price: 98 } as const;

  it("a routed limit order carries the builder and its fee into the trade log; a post-only one stays native", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(book));
    try {
      const routed = await planFor(limit, ctx());
      expect(routed.routed).toBe(true);
      expect(routed.builderFee).toBeCloseTo((2 * 98 * 5) / 10_000);
      expect(routed.record).toMatchObject({ venue: "phoenix", kind: "order", market: "SOL", side: "buy", size: 2, price: 98, notional: 196, orderType: "limit", builder: BUILDER, builderFeeBps: 5 });
      const post = await planFor({ ...limit, postOnly: true }, ctx());
      expect(post.routed).toBe(false);
      expect(post.builderFee).toBe(0);
      expect(post.record).toMatchObject({ orderType: "post-only", builder: null, builderFeeBps: 0 });
    } finally {
      f.mockRestore();
    }
  });
});

describe("parseBuildRequest play label", () => {
  it("keeps a known play and refuses anything else", () => {
    expect(parseBuildRequest({ action: "deposit", authority: A, amount: 5, play: "shield" })).toEqual({ action: "deposit", authority: A, amount: 5, play: "shield" });
    expect(parseBuildRequest({ action: "deposit", authority: A, amount: 5, play: "moon" })).toMatch(/play/);
    expect(parseBuildRequest({ action: "deposit", authority: A, amount: 5, play: null })).toEqual({ action: "deposit", authority: A, amount: 5 });
  });
});
