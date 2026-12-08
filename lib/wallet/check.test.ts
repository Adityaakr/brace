import { describe, expect, it } from "vitest";
import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Blockhash,
} from "@solana/kit";
import { getAddMemoInstruction } from "@solana-program/memo";
import { getTransferSolInstruction } from "@solana-program/system";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { buildWalletCheck, CHECK_PREFIX, inspectSignedCheck } from "./check";

const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";

function fakeRpc(simErr: unknown = null): RpcClient & { sims: unknown[][] } {
  const sims: unknown[][] = [];
  return {
    sims,
    async call<T>(method: string, params: unknown[]) {
      if (method !== "simulateTransaction") throw new Error(method);
      sims.push(params);
      return { value: { err: simErr, logs: [] } } as T;
    },
    async latestBlockhash() {
      return { blockhash: BLOCKHASH, lastValidBlockHeight: 123n };
    },
    async priorityFee() {
      return 0;
    },
  };
}

async function signed(memo: string, extra = false) {
  const payer = await generateKeyPairSigner();
  const ixs = [getAddMemoInstruction({ memo })];
  const other = await generateKeyPairSigner();
  const all = extra ? [...ixs, getTransferSolInstruction({ source: payer, destination: other.address, amount: 1n })] : ixs;
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: BLOCKHASH as Blockhash, lastValidBlockHeight: 1n }, m),
    (m) => appendTransactionMessageInstructions(all, m),
  );
  return { payer, base64: getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(msg)) };
}

describe("wallet check", () => {
  it("builds an unsigned memo transaction paid by the owner, and simulates it", async () => {
    const owner = (await generateKeyPairSigner()).address;
    const rpc = fakeRpc();
    const b = await buildWalletCheck(rpc, owner, Date.UTC(2026, 11, 8));
    expect(b.memo).toBe(`${CHECK_PREFIX} 2026-12-08T00:00:00.000Z`);
    expect(b.lastValidBlockHeight).toBe("123");
    expect(b.simulation).toEqual({ ok: true, error: null });
    const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(b.transaction)));
    expect(Object.keys(tx.signatures)).toEqual([owner]);
    expect(Object.values(tx.signatures)[0]).toBeNull();
    expect(rpc.sims[0][1]).toMatchObject({ sigVerify: false });
  });

  it("reports a wallet that cannot pay the fee", async () => {
    const b = await buildWalletCheck(fakeRpc("AccountNotFound"), (await generateKeyPairSigner()).address, 0);
    expect(b.simulation.ok).toBe(false);
    expect(b.simulation.error).toMatch(/SOL/);
  });

  it("relays only a signed Brace check", async () => {
    const ok = await signed(`${CHECK_PREFIX} now`);
    expect(inspectSignedCheck(ok.base64).payer).toBe(ok.payer.address);

    const other = await signed("hello");
    expect(() => inspectSignedCheck(other.base64)).toThrow(/only relays wallet checks/);
    const transfer = await signed(`${CHECK_PREFIX} now`, true);
    expect(() => inspectSignedCheck(transfer.base64)).toThrow(/only relays wallet checks/);

    // Unsigned: the build itself, sent back as is.
    const b = await buildWalletCheck(fakeRpc(), (await generateKeyPairSigner()).address, 0);
    expect(() => inspectSignedCheck(b.transaction)).toThrow(/not signed/);
    expect(() => inspectSignedCheck("@@")).toThrow();
  });
});
