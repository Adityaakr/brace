import { afterEach, describe, expect, it } from "vitest";
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Blockhash,
} from "@solana/kit";
import { POST } from "./route";

/*
 * The relay route refuses, before any network call, a signed transaction that
 * comes without the build token this deployment issues, or with a forged one.
 */

const saved = process.env.BRACE_ATTEST_SECRET;
const savedEnv = process.env.VERCEL_ENV;
afterEach(() => {
  if (saved === undefined) delete process.env.BRACE_ATTEST_SECRET;
  else process.env.BRACE_ATTEST_SECRET = saved;
  if (savedEnv === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = savedEnv;
});

async function signedPhoenixTx(): Promise<string> {
  const payer = await generateKeyPairSigner();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash, lastValidBlockHeight: 1n }, m),
    (m) =>
      appendTransactionMessageInstructions(
        [{ programAddress: address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih"), accounts: [{ address: payer.address, role: AccountRole.WRITABLE_SIGNER }], data: new Uint8Array([1]) }],
        m,
      ),
  );
  return getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(msg));
}

const post = (body: unknown) =>
  POST(new Request("http://brace.local/api/trade/send", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 200)}` }, body: JSON.stringify(body) }));

describe("POST /api/trade/send: the build token", () => {
  it("is required where this deployment issues tokens", async () => {
    process.env.BRACE_ATTEST_SECRET = "route-test-secret-0123456789abcdef";
    const res = await post({ transaction: await signedPhoenixTx(), lastValidBlockHeight: "100" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "build_required", error: expect.stringMatching(/Reload the page/) });
  });

  it("production without the secret sends nothing, rather than fall back to the allowlist alone", async () => {
    process.env.VERCEL_ENV = "production";
    delete process.env.BRACE_ATTEST_SECRET;
    const res = await post({ transaction: await signedPhoenixTx(), lastValidBlockHeight: "100" });
    expect(res.status).toBe(503);
  });

  it("refuses a forged token, and a token that is not a string", async () => {
    process.env.BRACE_ATTEST_SECRET = "route-test-secret-0123456789abcdef";
    const tx = await signedPhoenixTx();
    const forged = await post({ transaction: tx, lastValidBlockHeight: "100", build: "eyJ2IjoxfQ.bm90LWEtbWFj" });
    expect(forged.status).toBe(403);
    expect(await forged.json()).toMatchObject({ code: "not_built" });
    const bad = await post({ transaction: tx, lastValidBlockHeight: "100", build: 7 });
    expect(bad.status).toBe(400);
  });
});
