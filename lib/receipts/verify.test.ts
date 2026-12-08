import { getBase58Decoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { memoFor } from "./commit-core";
import { readOnChain } from "./verify";

const SHA = "3f".repeat(32);

function rpcReturning(tx: unknown): RpcClient {
  return {
    call: async <T,>(method: string) => {
      if (method !== "getTransaction") throw new Error(method);
      if (tx instanceof Error) throw tx;
      return tx as T;
    },
    latestBlockhash: async () => ({ blockhash: "x", lastValidBlockHeight: 0n }),
    priorityFee: async () => 0,
  };
}

describe("readOnChain", () => {
  it("reads the memo, block time and fee payer of a commitment", async () => {
    const memo = memoFor("fed-2026-12-09", SHA);
    const r = await readOnChain(
      rpcReturning({
        slot: 300_000_000,
        blockTime: 1_796_842_800 - 3_600,
        meta: { err: null, logMessages: ["Program ComputeBudget111111111111111111111111111111 invoke [1]", `Program log: Memo (len ${memo.length}): "${memo}"`] },
        transaction: { message: { accountKeys: ["BraceCommitKey1111111111111111111111111111", "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"] } },
      }),
      "SIG",
    );
    expect(r).toMatchObject({ found: true, sha256: SHA, eventId: "fed-2026-12-09", blockTime: (1_796_842_800 - 3_600) * 1000, feePayer: "BraceCommitKey1111111111111111111111111111", error: null });
  });

  it("reads the memo program Brace actually sends through (Memo4c2…: memo on its own log line)", async () => {
    // The shape of devnet tx 3d41Cb…syuh (Dec 8 2026): two log lines, not `Memo (len N): "…"`.
    const memo = memoFor("devnet-harness-1796731344", SHA);
    const r = await readOnChain(
      rpcReturning({
        slot: 530_816_029,
        blockTime: 1_796_731_346,
        meta: {
          err: null,
          logMessages: ["Program Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH invoke [1]", `Program log: Memo (len ${memo.length})`, `Program log: ${memo}`],
        },
        transaction: { message: { accountKeys: ["AqA7aRgxmxbccfyvCxsvyMkpkAzXt31V2c7J2E73EumD", "Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH"] } },
      }),
      "SIG",
    );
    expect(r).toMatchObject({ found: true, memo, sha256: SHA, eventId: "devnet-harness-1796731344", error: null });
  });

  it("prefers the memo instruction's own bytes over the logs", async () => {
    const memo = memoFor("cpi-2026-12-10", SHA);
    const data = getBase58Decoder().decode(new TextEncoder().encode(memo));
    const r = await readOnChain(
      rpcReturning({
        slot: 1,
        blockTime: 1,
        meta: { err: null, logMessages: ["Program log: something else"] },
        transaction: { message: { accountKeys: ["Payer11111111111111111111111111111111111111", "Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH"], instructions: [{ programIdIndex: 1, data }] } },
      }),
      "SIG",
    );
    expect(r).toMatchObject({ sha256: SHA, eventId: "cpi-2026-12-10", error: null });
  });

  it("says so when Solana does not have it, it failed, or the RPC is down", async () => {
    expect(await readOnChain(rpcReturning(null), "SIG")).toMatchObject({ found: false, error: expect.stringMatching(/does not have/) });
    expect(
      await readOnChain(rpcReturning({ slot: 1, blockTime: 1, meta: { err: { x: 1 }, logMessages: [] }, transaction: { message: { accountKeys: [] } } }), "SIG"),
    ).toMatchObject({ found: true, sha256: null, error: expect.stringMatching(/failed/) });
    expect(await readOnChain(rpcReturning(new Error("timeout")), "SIG")).toMatchObject({ found: false, error: expect.stringMatching(/did not answer/) });
  });
});
