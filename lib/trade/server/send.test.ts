import { describe, expect, it } from "vitest";
import {
  address,
  type Address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { computeBudgetIxs } from "./build";
import type { RpcClient } from "./rpc";
import { inspectSigned, sendAndConfirm } from "./send";

const PHOENIX = address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
const SYSTEM = address("11111111111111111111111111111111");
const N100 = BigInt(100);
const BLOCKHASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" as never;

async function signedTx(program: Address = PHOENIX, sign = true) {
  const signer = await generateKeyPairSigner();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: BLOCKHASH, lastValidBlockHeight: N100 }, m),
    (m) =>
      appendTransactionMessageInstructions(
        [...computeBudgetIxs(200_000, 1_000), { programAddress: program, data: new Uint8Array([1, 2, 3]) }],
        m,
      ),
  );
  const tx = sign ? await signTransactionMessageWithSigners(msg) : compileTransaction(msg);
  return getBase64EncodedWireTransaction(tx);
}

describe("inspectSigned", () => {
  it("accepts a signed Phoenix transaction and returns its signature", async () => {
    const { signature } = inspectSigned(await signedTx());
    expect(signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
  });

  it("refuses programs outside the allowlist", async () => {
    await expect(async () => inspectSigned(await signedTx(SYSTEM))).rejects.toThrow(/only relays Phoenix/);
  });

  it("accepts an extra allowed program (Flight) when configured", async () => {
    expect(() => inspectSigned("", new Set())).toThrow();
    const tx = await signedTx(SYSTEM);
    expect(inspectSigned(tx, new Set([SYSTEM])).signature).toBeTruthy();
  });

  it("refuses unsigned, garbage and oversized input", async () => {
    await expect(async () => inspectSigned(await signedTx(PHOENIX, false))).rejects.toThrow(/not signed/);
    expect(() => inspectSigned("!!!")).toThrow();
    expect(() => inspectSigned(Buffer.alloc(2000).toString("base64"))).toThrow(/bad size/);
  });
});

function fakeRpc(script: (method: string, n: number) => unknown): RpcClient & { log: string[] } {
  const log: string[] = [];
  const counts = new Map<string, number>();
  return {
    log,
    async call<T>(method: string) {
      const n = (counts.get(method) ?? 0) + 1;
      counts.set(method, n);
      log.push(method);
      const r = script(method, n);
      if (r instanceof Error) throw r;
      return r as T;
    },
    latestBlockhash: async () => ({ blockhash: "x", lastValidBlockHeight: N100 }),
    priorityFee: async () => 0,
  };
}

const fast = { sleep: async () => {}, pollMs: 1, timeoutMs: 1_000_000 };

describe("sendAndConfirm", () => {
  it("confirms after a couple of polls and rebroadcasts on the cadence", async () => {
    const rpc = fakeRpc((m, n) => {
      if (m === "sendTransaction") return "sig";
      if (m === "getBlockHeight") return 50;
      if (m === "getSignatureStatuses") {
        return { value: [n < 4 ? null : { slot: 9, err: null, confirmationStatus: "confirmed" }] };
      }
    });
    let t = 0;
    const s = await sendAndConfirm(rpc, "tx", "sig", { lastValidBlockHeight: N100, ...fast, now: () => t++ });
    expect(s).toEqual({ state: "confirmed", signature: "sig", slot: 9 });
    expect(rpc.log.filter((m) => m === "sendTransaction").length).toBe(2); // first send + 1 rebroadcast
  });

  it("reports on-chain failure", async () => {
    const rpc = fakeRpc((m) =>
      m === "sendTransaction"
        ? "sig"
        : { value: [{ slot: 1, err: { InstructionError: [2, { Custom: 1 }] }, confirmationStatus: "confirmed" }] },
    );
    const s = await sendAndConfirm(rpc, "tx", "sig", { lastValidBlockHeight: N100, ...fast });
    expect(s.state).toBe("failed");
  });

  it("expires once the block height passes lastValidBlockHeight", async () => {
    const rpc = fakeRpc((m) => (m === "sendTransaction" ? "sig" : m === "getBlockHeight" ? 101 : { value: [null] }));
    const s = await sendAndConfirm(rpc, "tx", "sig", { lastValidBlockHeight: N100, ...fast });
    expect(s).toEqual({ state: "expired", signature: "sig" });
  });

  it("returns failed when the first send is rejected", async () => {
    const rpc = fakeRpc(() => new Error("Transaction simulation failed: Blockhash not found"));
    const s = await sendAndConfirm(rpc, "tx", "sig", { lastValidBlockHeight: N100, ...fast });
    expect(s.state).toBe("failed");
  });

  it("times out to expired with a bounded number of RPC calls", async () => {
    const rpc = fakeRpc((m) => (m === "sendTransaction" ? "sig" : m === "getBlockHeight" ? 1 : { value: [null] }));
    let t = 0;
    const s = await sendAndConfirm(rpc, "tx", "sig", {
      lastValidBlockHeight: N100,
      sleep: async () => {},
      pollMs: 1_500,
      timeoutMs: 45_000,
      now: () => (t += 1_500),
    });
    expect(s.state).toBe("expired");
    expect(rpc.log.length).toBeLessThanOrEqual(60);
  });
});
