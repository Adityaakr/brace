import { describe, expect, it } from "vitest";
import { clampFee, createRpc, percentile } from "./rpc";
import { clientKey, parseBuildRequest, rateLimiter } from "./validate";

function fetchSeq(responses: (() => Response)[]) {
  let i = 0;
  const calls: string[] = [];
  const f = (async (_url: string, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)).method);
    return responses[Math.min(i++, responses.length - 1)]();
  }) as unknown as typeof fetch;
  return { f, calls };
}

const ok = (result: unknown) => () => Response.json({ jsonrpc: "2.0", id: 1, result });

describe("createRpc", () => {
  it("retries 429 and 5xx then succeeds, counting every attempt", async () => {
    const { f } = fetchSeq([() => new Response("", { status: 429 }), () => new Response("", { status: 503 }), ok(7)]);
    const rpc = createRpc("http://x", f);
    const m = { calls: 0 };
    expect(await rpc.call<number>("getBlockHeight", [], m)).toBe(7);
    expect(m.calls).toBe(3);
  });

  it("does not retry JSON-RPC errors", async () => {
    const { f, calls } = fetchSeq([() => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "bad" } })]);
    await expect(createRpc("http://x", f).call("x", [])).rejects.toThrow("bad");
    expect(calls).toHaveLength(1);
  });

  it("caches the blockhash and dedupes concurrent loads", async () => {
    const { f, calls } = fetchSeq([ok({ value: { blockhash: "abc", lastValidBlockHeight: 10 } })]);
    const rpc = createRpc("http://x", f);
    const [a, b] = await Promise.all([rpc.latestBlockhash(), rpc.latestBlockhash()]);
    await rpc.latestBlockhash();
    expect(a).toEqual({ blockhash: "abc", lastValidBlockHeight: BigInt(10) });
    expect(b).toBe(a);
    expect(calls).toEqual(["getLatestBlockhash"]);
  });

  it("prices priority fees at p75, clamped, and falls back to the floor on error", async () => {
    const fees = [0, 100, 200, 300, 400, 5_000].map((prioritizationFee, slot) => ({ slot, prioritizationFee }));
    const rpc = createRpc("http://x", fetchSeq([ok(fees)]).f);
    expect(await rpc.priorityFee(["m"], 50, 1_000_000)).toBe(400);
    const down = createRpc("http://x", fetchSeq([() => new Response("", { status: 500 })]).f);
    expect(await down.priorityFee(["m"], 50, 1_000)).toBe(50);
  });

  it("percentile and clamp", () => {
    expect(percentile([], 0.75)).toBe(0);
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
    expect(clampFee(10, 20, 30)).toBe(20);
    expect(clampFee(40, 20, 30)).toBe(30);
  });
});

describe("parseBuildRequest", () => {
  const order = {
    action: "order",
    authority: "DtsRq1Qcouov1dziTu96YUmNn1tJytWVVFHdXZJfcGW3",
    symbol: "SOL",
    side: "sell",
    size: 1,
    subaccountIndex: 1,
    slippageBps: 50,
    reduceOnly: true,
  };

  it("accepts a well-formed order and transfer", () => {
    expect(parseBuildRequest(order)).toEqual(order);
    const t = { action: "transfer", authority: order.authority, fromSubaccount: 0, toSubaccount: 2, amount: 50 };
    expect(parseBuildRequest(t)).toEqual(t);
  });

  it("rejects bad shapes with a message", () => {
    expect(parseBuildRequest(null)).toMatch(/JSON object/);
    expect(parseBuildRequest({ ...order, side: "long" })).toMatch(/side/);
    expect(parseBuildRequest({ ...order, size: "1" })).toMatch(/size/);
    expect(parseBuildRequest({ ...order, reduceOnly: "yes" })).toMatch(/reduceOnly/);
    expect(parseBuildRequest({ ...order, action: "launch" })).toMatch(/action/);
    expect(parseBuildRequest({ ...order, action: "withdraw" })).toMatch(/amount/);
    expect(parseBuildRequest({ action: "transfer", authority: "x", fromSubaccount: 0 })).toMatch(/required/);
  });
});

describe("rateLimiter", () => {
  it("allows `limit` hits per window per key", () => {
    const allow = rateLimiter(2, 1_000);
    expect([allow("a", 0), allow("a", 1), allow("a", 2), allow("b", 2), allow("a", 1_001)]).toEqual([
      true,
      true,
      false,
      true,
      true,
    ]);
  });

  it("keys on the forwarded client ip", () => {
    expect(clientKey(new Headers({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("1.2.3.4");
    expect(clientKey(new Headers())).toBe("anon");
  });
});
