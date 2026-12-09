import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  partiallySignTransaction,
  type Address,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import { computeBudgetIxs } from "@/lib/trade/server/build";
import { checkAgainstBuild, fingerprint, issueBuildToken, messageOf, resolveInstructions } from "@/lib/trade/server/guard";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { LIGHTHOUSE_PROGRAM } from "@/lib/trade/server/send";
import { logLandedWorld, logRelayedPhoenix } from "./relay";
import { reportTrade, resetReportLimitsForTests } from "./report";
import { issueTradeTag, readTradeTag, TAG_MAX_AGE_MS, verifyOnChain, type TradeDescriptor } from "./trades";

/*
 * The trade log's trust model: a record tag binds what Brace built to the
 * transaction's fingerprint, and nothing is logged until the chain shows that
 * exact transaction, signed by the tag's wallet. These run without a database
 * (stats writes are no-ops); lib/stats/stats.pg.test.ts covers the tables.
 */

const PHOENIX = address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
const BH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash;
const ORDER: TradeDescriptor = { venue: "phoenix", kind: "order", market: "SOL", side: "buy", size: 1.5, price: 140, notional: 210, orderType: "market" };

let trader: KeyPairSigner;
let stranger: KeyPairSigner;
let market: Address;
let traderPda: Address;
const SECRET = "test-secret-for-record-tags-0123456789";
let saved: string | undefined;

beforeAll(async () => {
  saved = process.env.BRACE_ATTEST_SECRET;
  process.env.BRACE_ATTEST_SECRET = SECRET;
  [trader, stranger] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
  [market, traderPda] = await Promise.all([generateKeyPairSigner().then((k) => k.address), generateKeyPairSigner().then((k) => k.address)]);
});
afterAll(() => {
  if (saved === undefined) delete process.env.BRACE_ATTEST_SECRET;
  else process.env.BRACE_ATTEST_SECRET = saved;
});

function order(data = [7, 1, 0, 0, 0, 100]): Instruction {
  return {
    programAddress: PHOENIX,
    accounts: [
      { address: trader.address, role: AccountRole.WRITABLE_SIGNER },
      { address: traderPda, role: AccountRole.WRITABLE },
      { address: market, role: AccountRole.WRITABLE },
    ],
    data: new Uint8Array(data),
  };
}

function message(ixs: Instruction[], payer: Address = trader.address, tables?: Record<string, Address[]>) {
  let m = pipe(
    createTransactionMessage({ version: 0 }),
    (x) => setTransactionMessageFeePayer(payer, x),
    (x) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: BH, lastValidBlockHeight: 1n }, x),
    (x) => appendTransactionMessageInstructions(ixs, x),
  );
  if (tables) m = compressTransactionMessageUsingAddressLookupTables(m, tables as never) as never;
  return m;
}

/** Unsigned wire bytes, as /api/trade/build returns them, plus the record tag it would issue. */
function build(ixs = [...computeBudgetIxs(200_000, 5_000), order()]) {
  const wire = getBase64EncodedWireTransaction(compileTransaction(message(ixs)));
  const m = messageOf(wire);
  const tag = issueTradeTag(trader.address, fingerprint(m.keys[0]!, resolveInstructions(m)), ORDER);
  return { wire, tag };
}

/** Signed by `signer`, as a wallet returns it: base64 and its signature. */
async function sign(ixs: Instruction[], signer: KeyPairSigner = trader, tables?: Record<string, Address[]>) {
  const tx = await partiallySignTransaction([signer.keyPair], compileTransaction(message(ixs, signer.address, tables)));
  const signature = getBase58Decoder().decode(Object.values(tx.signatures)[0]!);
  return { base64: getBase64EncodedWireTransaction(tx), signature };
}

/** An RPC whose getTransaction answers with `tx` (or null), as a confirmed transaction. */
function chain(tx: { base64: string } | null, o: { err?: unknown; loaded?: { writable: string[]; readonly: string[] } } = {}) {
  const call = vi.fn(async (method: string) => {
    if (method !== "getTransaction") throw new Error(`unexpected ${method}`);
    if (!tx) return null;
    return { slot: 42, blockTime: 1_796_900_000, transaction: [tx.base64, "base64"], meta: { err: o.err ?? null, loadedAddresses: o.loaded ?? { writable: [], readonly: [] } } };
  });
  return { call } as unknown as RpcClient & { call: typeof call };
}

describe("record tags", () => {
  it("round-trip what Brace built, cleaned and bound to the wallet", () => {
    const tag = issueTradeTag(trader.address, "fp", { ...ORDER, market: "SOL-PERP-with-a-very-long-name-that-is-cut-short-here" });
    const p = readTradeTag(tag);
    expect(p.p).toBe(trader.address);
    expect(p.f).toBe("fp");
    expect(p.d).toMatchObject({ venue: "phoenix", kind: "order", side: "buy", size: 1.5, price: 140, notional: 210 });
    expect(p.d.market!.length).toBeLessThanOrEqual(40);
  });

  it("refuse an edited payload, a forged MAC, junk and an old tag", () => {
    const tag = issueTradeTag(trader.address, "fp", ORDER);
    const [body, mac] = tag.split(".");
    const edited = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), d: { ...ORDER, notional: 1e9 } })).toString("base64url");
    expect(() => readTradeTag(`${edited}.${mac}`)).toThrow(/Not a record tag/);
    expect(() => readTradeTag(`${body}.AAAA`)).toThrow(/Not a record tag/);
    expect(() => readTradeTag("nope")).toThrow(/Not a record tag/);
    expect(() => readTradeTag(42)).toThrow(/record must be/);
    expect(() => readTradeTag(tag, Date.now() + TAG_MAX_AGE_MS + 1_000)).toThrow(/too old/);
  });

  it("bind the same fingerprint the relay's build token checks", async () => {
    const { wire, tag } = build();
    const token = issueBuildToken(wire)!;
    const s = await sign([...computeBudgetIxs(200_000, 5_000), order()]);
    const checked = await checkAgainstBuild(s.base64, token);
    expect(checked.fingerprint).toBe(readTradeTag(tag).f);
  });
});

describe("verifyOnChain", () => {
  it("confirms the exact transaction Brace built, signed by the tag's wallet", async () => {
    const { tag } = build();
    const s = await sign([...computeBudgetIxs(200_000, 5_000), order()]);
    const v = await verifyOnChain(chain(s), s.signature, readTradeTag(tag));
    expect(v).toMatchObject({ state: "confirmed", slot: 42 });
  });

  it("allows what a wallet adds when it signs (a priority fee, Lighthouse guards)", async () => {
    const { tag } = build();
    const guard: Instruction = { programAddress: address(LIGHTHOUSE_PROGRAM), accounts: [{ address: market, role: AccountRole.READONLY }], data: new Uint8Array([1]) };
    const s = await sign([...computeBudgetIxs(400_000, 90_000), order(), guard]);
    expect((await verifyOnChain(chain(s), s.signature, readTradeTag(tag))).state).toBe("confirmed");
  });

  it("is pending while the cluster has not confirmed it", async () => {
    const { tag } = build();
    const s = await sign([order()]);
    expect(await verifyOnChain(chain(null), s.signature, readTradeTag(tag))).toEqual({ state: "pending" });
  });

  it("rejects a transaction another wallet signed", async () => {
    const { tag } = build();
    const s = await sign([order()], stranger);
    expect(await verifyOnChain(chain(s), s.signature, readTradeTag(tag))).toMatchObject({ state: "rejected", reason: "another wallet signed it" });
  });

  it("rejects a transaction whose instructions differ from the build (another size)", async () => {
    const { tag } = build();
    const s = await sign([...computeBudgetIxs(200_000, 5_000), order([7, 1, 0, 0, 0, 255])]);
    expect(await verifyOnChain(chain(s), s.signature, readTradeTag(tag))).toMatchObject({ state: "rejected", reason: "not the transaction Brace built" });
  });

  it("rejects a signature that is not the transaction's own", async () => {
    const { tag } = build();
    const s = await sign([...computeBudgetIxs(200_000, 5_000), order()]);
    const other = await sign([order([9])]);
    expect(await verifyOnChain(chain(s), other.signature, readTradeTag(tag))).toMatchObject({ state: "rejected", reason: "signature mismatch" });
  });

  it("reports a transaction that landed but failed as failed", async () => {
    const { tag } = build();
    const s = await sign([...computeBudgetIxs(200_000, 5_000), order()]);
    expect(await verifyOnChain(chain(s, { err: { InstructionError: [2, { Custom: 1 }] } }), s.signature, readTradeTag(tag))).toMatchObject({ state: "failed" });
  });

  it("resolves accounts a wallet moved into a lookup table from the transaction's meta", async () => {
    const { tag } = build();
    const table = (await generateKeyPairSigner()).address;
    const s = await sign([...computeBudgetIxs(200_000, 5_000), order()], trader, { [table]: [market, traderPda] });
    const m = messageOf(s.base64);
    expect(m.lookups.length).toBe(1);
    const entries = [market, traderPda];
    const loaded = { writable: m.lookups[0]!.writable.map((i) => entries[i]!), readonly: m.lookups[0]!.readonly.map((i) => entries[i]!) };
    expect((await verifyOnChain(chain(s, { loaded }), s.signature, readTradeTag(tag))).state).toBe("confirmed");
  });
});

describe("reportTrade (sign-and-send wallets)", () => {
  const fast = { sleep: async () => {}, waitMs: 0, db: null };
  beforeEach(() => resetReportLimitsForTests());

  it("refuses a World tag: World buys are logged only by the relay that submitted them", async () => {
    const s = await sign([order()]);
    const tag = issueTradeTag(trader.address, "msghash", { venue: "world", kind: "world-buy", market: "WXFED", side: "yes", notional: 5 });
    const rpc = chain(s);
    expect((await reportTrade({ signature: s.signature, record: tag }, { rpc, ...fast })).status).toBe(403);
    expect(rpc.call).not.toHaveBeenCalled();
  });

  it("takes a few resends of one build, not an endless stream of signatures", async () => {
    const { tag } = build();
    const rpc = chain(null);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const s = await sign([order([7, i])]);
      statuses.push((await reportTrade({ signature: s.signature, record: tag }, { rpc, ...fast })).status);
    }
    expect(statuses).toEqual([202, 202, 202, 202, 429, 429]);
  });

  it("refuses a malformed signature and a bogus tag before touching the chain", async () => {
    const rpc = chain(null);
    expect((await reportTrade({ signature: "not-a-sig", record: build().tag }, { rpc, ...fast })).status).toBe(400);
    const s = await sign([order()]);
    expect((await reportTrade({ signature: s.signature, record: "forged.tag" }, { rpc, ...fast })).status).toBe(403);
    expect(rpc.call).not.toHaveBeenCalled();
  });

  it("rejects a real signature that is not the built transaction, and stores nothing", async () => {
    const { tag } = build();
    const s = await sign([order([1, 2, 3])]);
    const out = await reportTrade({ signature: s.signature, record: tag }, { rpc: chain(s), ...fast });
    expect(out).toEqual({ status: 422, body: { state: "rejected", reason: "not the transaction Brace built" } });
  });

  it("confirms the built transaction", async () => {
    const { tag } = build();
    const s = await sign([...computeBudgetIxs(200_000, 5_000), order()]);
    const out = await reportTrade({ signature: s.signature, record: tag }, { rpc: chain(s), ...fast });
    expect(out.status).toBe(200);
    expect(out.body.state).toBe("confirmed");
  });

  it("answers pending (202) when the cluster has not confirmed it within the wait, polling until then", async () => {
    const { tag } = build();
    const s = await sign([order()]);
    let t = 0;
    const rpc = chain(null);
    const out = await reportTrade({ signature: s.signature, record: tag }, { rpc, now: () => (t += 1_000), sleep: async () => {}, waitMs: 5_000, db: null });
    expect(out.status).toBe(202);
    expect(rpc.call.mock.calls.length).toBeGreaterThan(1);
  });
});

describe("logRelayedPhoenix", () => {
  it("logs only when the tag is for this wallet and this transaction", async () => {
    const { tag } = build();
    const s = await sign([...computeBudgetIxs(200_000, 5_000), order()]);
    expect(await logRelayedPhoenix({ tag, signature: s.signature, signedBase64: s.base64, fingerprint: null, slot: 1 })).toMatchObject({ logged: true, d: { kind: "order" } });
    const changed = await sign([order([5])]);
    expect(await logRelayedPhoenix({ tag, signature: changed.signature, signedBase64: changed.base64, fingerprint: null, slot: 1 })).toMatchObject({
      logged: false,
      reason: "tag is for another transaction",
    });
    const theirs = await sign([...computeBudgetIxs(200_000, 5_000), order()], stranger);
    expect(await logRelayedPhoenix({ tag, signature: theirs.signature, signedBase64: theirs.base64, fingerprint: null, slot: 1 })).toMatchObject({
      logged: false,
      reason: "tag is for another wallet",
    });
    expect(await logRelayedPhoenix({ tag: undefined, signature: s.signature, signedBase64: s.base64, fingerprint: null, slot: 1 })).toMatchObject({ logged: false });
  });
});

describe("logLandedWorld", () => {
  it("logs a World buy only for the order message and wallet the tag names", async () => {
    const s = await sign([order()]);
    const tag = issueTradeTag(trader.address, "msghash", { venue: "world", kind: "world-buy", market: "WXFED", side: "yes", notional: 5 });
    expect(await logLandedWorld({ tag, signature: s.signature, wallet: trader.address, orderToken: "123.msghash.mac" })).toEqual({ logged: true });
    expect(await logLandedWorld({ tag, signature: s.signature, wallet: trader.address, orderToken: "123.other.mac" })).toMatchObject({ logged: false });
    expect(await logLandedWorld({ tag, signature: s.signature, wallet: stranger.address, orderToken: "123.msghash.mac" })).toMatchObject({ logged: false });
  });
});
