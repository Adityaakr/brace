import {
  appendTransactionMessageInstruction,
  address,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  generateKeyPair,
  getAddressFromPublicKey,
  getBase58Encoder,
  getSignatureFromTransaction,
  getTransactionEncoder,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WORLD_ORDER_V0 } from "./__fixtures__/order-v0";
import { orderWorld, quoteWorld, sendOutcome, signedTxId, submitWorld, waitWorldConfirmed, wireBlockhash, worldCoverQuote, WorldBuyError } from "./browser";
import type { WorldCoverQuote } from "./types";

const QUOTE: WorldCoverQuote = {
  state: "ok",
  kind: "hedge",
  eventId: "fed-2026-12-09",
  eventTicker: "WXFEDTARGET-26DEC",
  marketTicker: "WXFEDTARGET-26DEC-3",
  pays: "the Fed's decision is “50+ bps increase”",
  side: "yes",
  options: [],
  payUsd: 0.55,
  getUsd: 25,
  contracts: 25,
  price: 0.022,
  maxContracts: 4000,
  capped: false,
  wantedUsd: 25,
  priceImpactPct: 0.1,
  slippageBps: 100,
  quotedAt: 1_000,
  staleAt: 16_000,
  transaction: null,
  lastValidBlockHeight: null,
  url: "https://world.xyz/event/WXFEDTARGET-26DEC",
  executable: true,
  blockedReason: null,
  needsAttest: false,
};

function respond(...bodies: { status?: number; body: unknown }[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  let i = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const b = bodies[Math.min(i++, bodies.length - 1)];
    return new Response(JSON.stringify(b.body), { status: b.status ?? 200 });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("World browser contract", () => {
  it("maps a World quote onto the ticket's CoverQuote: premium in, payout out", () => {
    const c = worldCoverQuote(QUOTE);
    expect(c).toMatchObject({ venue: "World", premium: 0.55, payout: 25, contracts: 25, executable: true, expiresAt: 16_000 });
    expect(c.title).toBe("Pay $0.55 to get $25.00 back if the Fed's decision is “50+ bps increase”.");
  });

  it("quotes through Brace's route only, and passes World's refusals through as results", async () => {
    const calls = respond({ body: { state: "unavailable", reason: "World quotes are off on this deployment: no World API key is set.", fallback: null } });
    const r = await quoteWorld({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 });
    expect(r.state).toBe("unavailable");
    expect(calls[0].url).toBe("/api/world/quote");
    expect(JSON.parse(String(calls[0].init?.body))).not.toHaveProperty("wallet");
  });

  it("throws a readable error when Brace's route fails without a result", async () => {
    respond({ status: 400, body: { error: "payoutUsd must be between 1 and 250000.", code: "bad-request" } });
    await expect(quoteWorld({ kind: "hedge", eventId: "x", side: "long", payoutUsd: 0 })).rejects.toThrow(/payoutUsd/);
  });

  it("refuses the order when World moved, carrying the fresh quote", async () => {
    respond({ status: 409, body: { ...QUOTE, getUsd: 20, error: "World's price moved: it is now $0.55 for $20.00, less than the $25.00 you accepted.", code: "moved" } });
    const err = await orderWorld({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, "W", QUOTE).catch((e) => e);
    expect(err).toBeInstanceOf(WorldBuyError);
    expect(err.code).toBe("moved");
    expect(err.message).toMatch(/less than/);
    expect(err.fresh?.state).toBe("ok");
  });

  it("sends the accepted cost, payout and market with the order, and needs the token back", async () => {
    const calls = respond({ body: { ...QUOTE, transaction: "TX", token: "T" } });
    await expect(orderWorld({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, "W", QUOTE)).resolves.toMatchObject({ transaction: "TX", token: "T" });
    expect(JSON.parse(String(calls[0].init?.body)).accepted).toEqual({ payUsd: 0.55, getUsd: 25, marketTicker: "WXFEDTARGET-26DEC-3" });
    respond({ body: { ...QUOTE, transaction: "TX" } });
    await expect(orderWorld({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, "W", QUOTE)).rejects.toBeInstanceOf(WorldBuyError);
  });

  it("returns Lander's signature, or says the send failed and which id to confirm", async () => {
    const calls = respond({ body: { signature: "SIG" } });
    await expect(submitWorld("AAAA", "W", "TOKEN")).resolves.toEqual({ signature: "SIG" });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ signed: "AAAA", wallet: "W", token: "TOKEN" });
    // With the issued order (so a wallet's additions can be checked), and a newer height when the wallet changed the blockhash.
    const sent = respond({ body: { signature: "SIG", lastValidBlockHeight: 900 } });
    await expect(submitWorld("AAAA", "W", "TOKEN", "ORDER")).resolves.toEqual({ signature: "SIG", lastValidBlockHeight: 900 });
    expect(JSON.parse(String(sent[0].init?.body))).toEqual({ signed: "AAAA", wallet: "W", token: "TOKEN", order: "ORDER" });
    respond({ status: 502, body: { error: "World's Lander did not accept the transaction.", code: "send-failed", expected: "SIG2" } });
    await expect(submitWorld("AAAA", "W", "TOKEN")).rejects.toMatchObject({ code: "send-failed", expected: "SIG2" });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network");
    });
    await expect(submitWorld("AAAA", "W", "TOKEN")).rejects.toMatchObject({ code: "send-unknown", expected: null });
  });

  it("after signing, re-enables buying only on a refusal Brace made before relaying", async () => {
    // Brace refused before Lander saw anything: nothing was sent.
    for (const code of ["bad-request", "bad-signed", "wallet-modified", "blocked"]) expect(sendOutcome(new WorldBuyError("no", code), "ID")).toEqual({ next: "failed" });
    // Lander answered with an error: confirm Brace's id for the transaction.
    expect(sendOutcome(new WorldBuyError("lander", "venue", null, "EXPECTED"), "ID")).toEqual({ next: "confirm", id: "EXPECTED" });
    // A 5xx with no body, or a dropped connection: confirm the id read from the signed bytes.
    respond({ status: 504, body: "gateway timeout" });
    const e504 = await submitWorld("AAAA", "W", "T").catch((e) => e);
    expect(sendOutcome(e504, "ID")).toEqual({ next: "confirm", id: "ID" });
    expect(sendOutcome(new TypeError("network"), "ID")).toEqual({ next: "confirm", id: "ID" });
    // No id anywhere (World signs first): hold the buy.
    expect(sendOutcome(e504, null)).toEqual({ next: "hold" });
  });

  it("reads a signed transaction's id from its wire bytes, as @solana/kit does", async () => {
    const user = await generateKeyPair();
    const other = await generateKeyPair();
    const payer = await getAddressFromPublicKey(user.publicKey);
    const cosigner = await getAddressFromPublicKey(other.publicKey);
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(payer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash("11111111111111111111111111111111"), lastValidBlockHeight: 10n }, m),
      (m) =>
        appendTransactionMessageInstruction(
          { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), accounts: [{ address: cosigner, role: 2 }], data: new Uint8Array([1]) },
          m,
        ),
    );
    const tx = compileTransaction(msg);
    const signed = await partiallySignTransaction([user], tx);
    const wire = new Uint8Array(getTransactionEncoder().encode(signed));
    expect(signedTxId(wire)).toBe(getSignatureFromTransaction(signed));
    expect(signedTxId(new Uint8Array(getTransactionEncoder().encode(tx)))).toBeNull();
  });

  it("reads a transaction's blockhash from its wire bytes, to tell when a wallet signed with another one", () => {
    const real = Uint8Array.from(Buffer.from(WORLD_ORDER_V0, "base64"));
    // World's order on Dec 8 2026 was built on blockhash 7fCua4…kLPm.
    expect(wireBlockhash(real)).toBe(Buffer.from(getBase58Encoder().encode("7fCua4VasPHZgs47gnG3yZjgUfUF3mmSm3TFiE9ekLPm")).toString("hex"));
    expect(wireBlockhash(real.subarray(0, 200))).toBeNull();
    expect(wireBlockhash(new Uint8Array([]))).toBeNull();
  });

  it("gives up on a stalled confirm poll and polls again", async () => {
    vi.useFakeTimers();
    let n = 0;
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      // The first poll hangs until it is aborted; the second answers.
      if (n++ === 0) return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      return Promise.resolve(new Response(JSON.stringify({ state: "confirmed" })));
    });
    const p = waitWorldConfirmed("SIG", 123, { timeoutMs: 60_000 });
    await vi.advanceTimersByTimeAsync(12_000);
    await expect(p).resolves.toMatchObject({ state: "confirmed" });
    vi.useRealTimers();
  });

  it("polls confirmation until it settles and links Solscan", async () => {
    vi.useFakeTimers();
    respond({ body: { state: "pending" } }, { body: { state: "confirmed" } });
    const p = waitWorldConfirmed("SIG", 123, { timeoutMs: 10_000 });
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(p).resolves.toEqual({ state: "confirmed", error: null, explorer: "https://solscan.io/tx/SIG" });
    vi.useRealTimers();
  });
});
