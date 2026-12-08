import { describe, expect, it } from "vitest";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Blockhash,
} from "@solana/kit";
import { getAddMemoInstruction, MEMO_PROGRAM_ADDRESS } from "@solana-program/memo";
import { staticAccounts } from "./send";

/** The relay's program allowlist reads untrusted bytes: it must stay bounded and refuse what it cannot read. */
describe("staticAccounts", () => {
  async function message(version: 0 | "legacy") {
    const payer = (await generateKeyPairSigner()).address;
    const msg = pipe(
      createTransactionMessage({ version }),
      (m) => setTransactionMessageFeePayer(payer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash, lastValidBlockHeight: 1n }, m),
      (m) => appendTransactionMessageInstructions([getAddMemoInstruction({ memo: "x" })], m),
    );
    const wire = new Uint8Array(getTransactionEncoder().encode(compileTransaction(msg)));
    return { payer, msg: getTransactionDecoder().decode(wire).messageBytes as unknown as Uint8Array };
  }

  it("reads legacy and v0 messages", async () => {
    for (const v of ["legacy", 0] as const) {
      const { payer, msg } = await message(v);
      const { keys, programIndexes } = staticAccounts(msg);
      expect(keys).toEqual([payer, MEMO_PROGRAM_ADDRESS]);
      expect(programIndexes).toEqual([1]);
    }
  });

  it("refuses a non-canonical length (a trailing zero continuation byte), as the runtime does", async () => {
    const { msg } = await message("legacy");
    // Header (3 bytes), then the key count as one byte (2): spell it 0x82 0x00 instead.
    const bad = new Uint8Array([...msg.subarray(0, 3), 0x82, 0x00, ...msg.subarray(4)]);
    expect(() => staticAccounts(msg)).not.toThrow();
    expect(() => staticAccounts(bad)).toThrow();
  });

  it("refuses other versions and truncated messages", async () => {
    const { msg } = await message(0);
    const v1 = msg.slice();
    v1[0] = 0x81;
    expect(() => staticAccounts(v1)).toThrow(/legacy and version 0/);
    expect(() => staticAccounts(msg.subarray(0, msg.length - 3))).toThrow(/could not be decoded/);
  });

  it("refuses a huge instruction count at once instead of looping", () => {
    // A legacy header, one key, a blockhash, then an instruction count of 2^31 - 1.
    const msg = new Uint8Array([1, 0, 0, 1, ...new Array(32).fill(7), ...new Array(32).fill(9), 0xff, 0xff, 0xff, 0xff, 0x07]);
    const t = performance.now();
    expect(() => staticAccounts(msg)).toThrow(/could not be decoded/);
    expect(performance.now() - t).toBeLessThan(50);
    const ff = new Uint8Array([1, 0, 0, 1, ...new Array(32).fill(7), ...new Array(32).fill(9), 0xff, 0xff, 0x0f]);
    expect(() => staticAccounts(ff)).toThrow(/could not be decoded/);
  });
});
