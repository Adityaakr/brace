import { describe, expect, it } from "vitest";
import { readTradeConfig } from "../config";
import { buildTransaction } from "./build";
import type { RpcClient } from "./rpc";

const A = "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";
const PHOENIX = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";

/** Phoenix's activation answer: one instruction, so no Phoenix SDK state is needed. */
const fetchImpl = (async () =>
  new Response(
    JSON.stringify({ includeRegisterTrader: true, instructions: [{ programId: PHOENIX, data: [1, 2, 3], keys: [{ pubkey: A, isSigner: true, isWritable: true }] }] }),
  )) as unknown as typeof fetch;

function rpcWith(sims: { err: unknown; unitsConsumed?: number }[]): RpcClient & { simulations: number } {
  const rpc = {
    simulations: 0,
    call: async <T,>(method: string): Promise<T> => {
      if (method !== "simulateTransaction") throw new Error(method);
      const v = sims[Math.min(rpc.simulations++, sims.length - 1)];
      return { value: { logs: [], unitsConsumed: v.unitsConsumed ?? 5_000, err: v.err } } as T;
    },
    latestBlockhash: async () => ({ blockhash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", lastValidBlockHeight: 100n }),
    priorityFee: async () => 1_000,
  };
  return rpc as unknown as RpcClient & { simulations: number };
}

describe("buildTransaction simulation", () => {
  const deps = (rpc: RpcClient) => ({ config: readTradeConfig({}), rpc, now: () => 0, fetchImpl, sleep: async () => undefined });

  it("simulates again once when the RPC node has not seen the blockhash yet", async () => {
    const rpc = rpcWith([{ err: "BlockhashNotFound" }, { err: null }]);
    const r = await buildTransaction({ action: "activate", authority: A }, deps(rpc));
    expect(rpc.simulations).toBe(2);
    expect(r.simulation.ok).toBe(true);
  });

  it("reports a blockhash that stays unknown, and does not retry other failures", async () => {
    const stale = rpcWith([{ err: "BlockhashNotFound" }]);
    expect((await buildTransaction({ action: "activate", authority: A }, deps(stale))).simulation.error).toMatch(/expired/);
    expect(stale.simulations).toBe(2);
    const broke = rpcWith([{ err: "InvalidAccountForFee" }]);
    expect((await buildTransaction({ action: "activate", authority: A }, deps(broke))).simulation.error).toMatch(/no SOL/);
    expect(broke.simulations).toBe(1);
  });
});
