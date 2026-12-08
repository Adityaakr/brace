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
import { AccountRole, address, type Instruction } from "@solana/kit";
import { computeBudgetIxs } from "@/lib/trade/server/build";
import { LIGHTHOUSE_PROGRAM } from "@/lib/trade/server/send";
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

async function signed(memo: string, extra?: "transfer" | "memo" | "wallet") {
  const payer = await generateKeyPairSigner();
  const ixs = [getAddMemoInstruction({ memo })];
  const other = await generateKeyPairSigner();
  // What a wallet adds when it signs: its own priority fee, and a Lighthouse guard check (Phantom).
  const guard: Instruction = {
    programAddress: address(LIGHTHOUSE_PROGRAM),
    accounts: [{ address: other.address, role: AccountRole.WRITABLE }],
    data: new Uint8Array([2, 0, 1]),
  };
  const all =
    extra === "transfer"
      ? [...ixs, getTransferSolInstruction({ source: payer, destination: other.address, amount: 1n })]
      : extra === "memo"
        ? [...ixs, getAddMemoInstruction({ memo })]
        : extra === "wallet"
          ? [...computeBudgetIxs(20_000, 50_000), ...ixs, guard]
          : ixs;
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
    const memo = `${CHECK_PREFIX} 2026-12-08T12:00:00.000Z`;
    const ok = await signed(memo);
    expect((await inspectSignedCheck(ok.base64)).payer).toBe(ok.payer.address);

    const other = await signed("hello");
    await expect(inspectSignedCheck(other.base64)).rejects.toThrow(/only relays wallet checks/);
    // The prefix alone is not enough: the memo is exactly what the build writes.
    const loose = await signed(`${CHECK_PREFIX} now`);
    await expect(inspectSignedCheck(loose.base64)).rejects.toThrow(/only relays wallet checks/);
    const transfer = await signed(memo, "transfer");
    await expect(inspectSignedCheck(transfer.base64)).rejects.toThrow(/only relays wallet checks/);
    const twoMemos = await signed(memo, "memo");
    await expect(inspectSignedCheck(twoMemos.base64)).rejects.toThrow(/only relays wallet checks/);
    // A wallet's own priority fee and Phantom's Lighthouse guard around the memo: still the check.
    const walletAdded = await signed(memo, "wallet");
    expect((await inspectSignedCheck(walletAdded.base64)).payer).toBe(walletAdded.payer.address);

    // Unsigned: the build itself, sent back as is.
    const b = await buildWalletCheck(fakeRpc(), (await generateKeyPairSigner()).address, 0);
    await expect(inspectSignedCheck(b.transaction)).rejects.toThrow(/not signed/);
    await expect(inspectSignedCheck("@@")).rejects.toThrow();
  });

  it("refuses a forged signature and any other message version", async () => {
    const ok = await signed(`${CHECK_PREFIX} 2026-12-08T12:00:00.000Z`);
    const bytes = new Uint8Array(getBase64Encoder().encode(ok.base64));
    // Wire: [1 signature][64 bytes][message]. Flip a signature bit.
    const forged = bytes.slice();
    forged[10] ^= 1;
    await expect(inspectSignedCheck(b64(forged))).rejects.toThrow(/different wallet/);
    // The message starts at byte 65 with the version prefix 0x80 (v0): make it v1.
    const v1 = bytes.slice();
    expect(v1[65]).toBe(0x80);
    v1[65] = 0x81;
    await expect(inspectSignedCheck(b64(v1))).rejects.toThrow();
  });
});

function b64(u: Uint8Array): string {
  return Buffer.from(u).toString("base64");
}
