import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
} from "@solana/kit";
import { computeBudgetIxs } from "./build";
import { BUILD_TOKEN_TTL_MS, checkAgainstBuild, decodeLookupTables, issueBuildToken } from "./guard";
import { inspectSigned, LIGHTHOUSE_PROGRAM } from "./send";

/*
 * The relay's "Brace built this" check, against what real wallets do to a
 * transaction when they sign it (inbox 011: "Brace only relays Phoenix
 * transactions it built." on a real wallet). Each case compiles the wallet's
 * version of the transaction with @solana/kit, as a wallet would.
 */

const PHOENIX = address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
const EMBER = address("EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy");
const SYSTEM = address("11111111111111111111111111111111");
const LIGHTHOUSE = address(LIGHTHOUSE_PROGRAM);
const BH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash;
const BH2 = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" as Blockhash;

let payer: Address;
let other: Address;
let market: Address;
let trader: Address;
let vault: Address;
let memory: Address;

function phoenixIx(data = [7, 1, 0, 0, 0, 0, 0, 0, 100]): Instruction {
  return {
    programAddress: PHOENIX,
    accounts: [
      { address: payer, role: AccountRole.WRITABLE_SIGNER },
      { address: trader, role: AccountRole.WRITABLE },
      { address: market, role: AccountRole.WRITABLE },
    ],
    data: new Uint8Array(data),
  };
}
function emberIx(): Instruction {
  return {
    programAddress: EMBER,
    accounts: [
      { address: payer, role: AccountRole.WRITABLE_SIGNER },
      { address: vault, role: AccountRole.WRITABLE },
    ],
    data: new Uint8Array([3, 64, 66, 15, 0]),
  };
}
/** A Lighthouse assertion as Phantom adds it: reads an account, writes its own memory account. */
function lighthouseIx(target: Address): Instruction {
  return {
    programAddress: LIGHTHOUSE,
    accounts: [
      { address: memory, role: AccountRole.WRITABLE },
      { address: target, role: AccountRole.READONLY },
    ],
    data: new Uint8Array([2, 0, 1, 2, 3]),
  };
}

function wire(ixs: Instruction[], o: { feePayer?: Address; blockhash?: Blockhash; tables?: Record<string, Address[]> } = {}): string {
  let msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(o.feePayer ?? payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: o.blockhash ?? BH, lastValidBlockHeight: 1n }, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  if (o.tables) msg = compressTransactionMessageUsingAddressLookupTables(msg, o.tables as never) as never;
  return getBase64EncodedWireTransaction(compileTransaction(msg));
}

/** The same bytes with a (fake) wallet signature in the fee payer's slot. */
function signed(base64: string): string {
  const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(base64)));
  const first = Object.keys(tx.signatures)[0];
  const bytes = getTransactionEncoder().encode({ ...tx, signatures: { ...tx.signatures, [first]: new Uint8Array(64).fill(9) } } as never);
  return Buffer.from(bytes as Uint8Array).toString("base64");
}

/** What Brace builds: two compute-budget instructions, then the action. */
const braceIxs = () => [...computeBudgetIxs(200_000, 5_000), phoenixIx(), emberIx()];

const SECRET = "test-secret-for-build-tokens-0123456789";
let saved: string | undefined;
beforeAll(async () => {
  saved = process.env.BRACE_ATTEST_SECRET;
  process.env.BRACE_ATTEST_SECRET = SECRET;
  [payer, other, market, trader, vault, memory] = await Promise.all(Array.from({ length: 6 }, async () => (await generateKeyPairSigner()).address));
});
afterAll(() => {
  if (saved === undefined) delete process.env.BRACE_ATTEST_SECRET;
  else process.env.BRACE_ATTEST_SECRET = saved;
});

function built() {
  const tx = wire(braceIxs());
  const token = issueBuildToken(tx);
  if (!token) throw new Error("no token");
  return { tx, token };
}

describe("build token: what wallets add is allowed", () => {
  it("the transaction exactly as built", async () => {
    const { tx, token } = built();
    await expect(checkAgainstBuild(signed(tx), token)).resolves.toMatchObject({ blockhashChanged: false, walletAdded: [] });
  });

  it("Phantom: Lighthouse guard assertions after each instruction, with their own accounts", async () => {
    const { token } = built();
    const phantom = wire([...computeBudgetIxs(200_000, 5_000), phoenixIx(), lighthouseIx(market), emberIx(), lighthouseIx(vault)]);
    await expect(checkAgainstBuild(signed(phantom), token)).resolves.toMatchObject({ blockhashChanged: false, walletAdded: [LIGHTHOUSE_PROGRAM] });
  });

  it("a wallet that sets its own priority fee: replaced, dropped or added compute-budget instructions", async () => {
    const { token } = built();
    const replaced = wire([...computeBudgetIxs(400_000, 250_000), phoenixIx(), emberIx()]);
    const priceOnly = wire([computeBudgetIxs(1, 90_000)[1], phoenixIx(), emberIx()]);
    const none = wire([phoenixIx(), emberIx()]);
    for (const t of [replaced, priceOnly, none]) await expect(checkAgainstBuild(signed(t), token)).resolves.toMatchObject({ blockhashChanged: false });
  });

  it("a wallet that adds a memo", async () => {
    const { token } = built();
    const memo: Instruction = { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), data: new TextEncoder().encode("signed in wallet") };
    await expect(checkAgainstBuild(signed(wire([...braceIxs(), memo])), token)).resolves.toMatchObject({ blockhashChanged: false });
  });

  it("a wallet that refreshes the blockhash: allowed, and reported so the relay re-reads the expiry", async () => {
    const { token } = built();
    await expect(checkAgainstBuild(signed(wire(braceIxs(), { blockhash: BH2 })), token)).resolves.toMatchObject({ blockhashChanged: true, walletAdded: [] });
  });

  it("a wallet that moves accounts into an address lookup table: resolved from the table, then matched", async () => {
    const { token } = built();
    const table = (await generateKeyPairSigner()).address;
    const compressed = wire(braceIxs(), { tables: { [table]: [market, vault, trader] } });
    const loadTables = async (ts: string[]) => new Map(ts.map((t) => [t, t === table ? [market, vault, trader] : []]));
    await expect(checkAgainstBuild(signed(compressed), token, { loadTables })).resolves.toMatchObject({ blockhashChanged: false });
    // A table that does not hold what the indexes point at, or no way to read tables: refused.
    const wrong = async (ts: string[]) => new Map(ts.map((t) => [t, [market]]));
    await expect(checkAgainstBuild(signed(compressed), token, { loadTables: wrong })).rejects.toMatchObject({ code: "wallet_modified" });
    await expect(checkAgainstBuild(signed(compressed), token)).rejects.toMatchObject({ code: "wallet_modified" });
  });
});

describe("build token: any other change is refused, in words", () => {
  it("a changed amount", async () => {
    const { token } = built();
    const t = wire([...computeBudgetIxs(200_000, 5_000), phoenixIx([7, 1, 0, 0, 0, 0, 0, 0, 101]), emberIx()]);
    await expect(checkAgainstBuild(signed(t), token)).rejects.toMatchObject({ code: "wallet_modified", message: expect.stringMatching(/an instruction, account or amount differs/) });
  });

  it("a changed account", async () => {
    const { token } = built();
    const ix = phoenixIx();
    const swapped: Instruction = { ...ix, accounts: [ix.accounts![0], { address: other, role: AccountRole.WRITABLE }, ix.accounts![2]] };
    await expect(checkAgainstBuild(signed(wire([...computeBudgetIxs(200_000, 5_000), swapped, emberIx()])), token)).rejects.toMatchObject({ code: "wallet_modified" });
  });

  it("reordered instructions", async () => {
    const { token } = built();
    await expect(checkAgainstBuild(signed(wire([...computeBudgetIxs(200_000, 5_000), emberIx(), phoenixIx()])), token)).rejects.toMatchObject({ code: "wallet_modified" });
  });

  it("an added instruction from another program is named", async () => {
    const { token } = built();
    const transfer: Instruction = {
      programAddress: SYSTEM,
      accounts: [
        { address: payer, role: AccountRole.WRITABLE_SIGNER },
        { address: other, role: AccountRole.WRITABLE },
      ],
      data: new Uint8Array([2, 0, 0, 0, 64, 66, 15, 0, 0, 0, 0, 0]),
    };
    await expect(checkAgainstBuild(signed(wire([...braceIxs(), transfer])), token)).rejects.toMatchObject({
      code: "wallet_modified",
      message: expect.stringContaining("program 1111…1111"),
    });
  });

  it("another fee payer", async () => {
    const { token } = built();
    await expect(checkAgainstBuild(signed(wire(braceIxs(), { feePayer: other })), token)).rejects.toMatchObject({ code: "wallet_modified", message: expect.stringMatching(/who pays/) });
  });

  it("an expired, forged or foreign token", async () => {
    const { tx, token } = built();
    await expect(checkAgainstBuild(signed(tx), token, { now: Date.now() + BUILD_TOKEN_TTL_MS + 1 })).rejects.toMatchObject({ code: "build_expired" });
    const [body, mac] = token.split(".");
    const forged = `${Buffer.from(Buffer.from(body, "base64url").toString().replace(/"e":\d+/, '"e":9999999999999')).toString("base64url")}.${mac}`;
    await expect(checkAgainstBuild(signed(tx), forged)).rejects.toMatchObject({ code: "not_built" });
    await expect(checkAgainstBuild(signed(tx), "nonsense")).rejects.toMatchObject({ code: "not_built" });
    const otherBuild = issueBuildToken(wire([...computeBudgetIxs(200_000, 5_000), phoenixIx([9])]))!;
    await expect(checkAgainstBuild(signed(tx), otherBuild)).rejects.toMatchObject({ code: "wallet_modified" });
  });

  it("a token with anything after its MAC, or for the other relay mode", async () => {
    const { tx, token } = built();
    await expect(checkAgainstBuild(signed(tx), `${token}.junk`)).rejects.toMatchObject({ code: "not_built" });
    await expect(checkAgainstBuild(signed(tx), token, { relay: "phoenix-onboard" })).rejects.toMatchObject({ code: "not_built" });
    const onboard = issueBuildToken(tx, "phoenix-onboard")!;
    await expect(checkAgainstBuild(signed(tx), onboard, { relay: "phoenix-onboard" })).resolves.toMatchObject({ blockhashChanged: false });
    await expect(checkAgainstBuild(signed(tx), onboard)).rejects.toMatchObject({ code: "not_built" });
  });

  it("no token for a build with no Brace instruction (it would vouch for whatever a wallet adds)", () => {
    expect(() => issueBuildToken(wire([...computeBudgetIxs(200_000, 5_000)]))).toThrow(/no Brace instruction/);
  });

  it("no token without a secret, and a secret's token does not verify under another", async () => {
    const { tx, token } = built();
    process.env.BRACE_ATTEST_SECRET = "";
    expect(issueBuildToken(tx)).toBeNull();
    await expect(checkAgainstBuild(signed(tx), token)).rejects.toMatchObject({ code: "not_built" });
    process.env.BRACE_ATTEST_SECRET = "another-secret-entirely-0123456789";
    await expect(checkAgainstBuild(signed(tx), token)).rejects.toMatchObject({ code: "not_built" });
    process.env.BRACE_ATTEST_SECRET = SECRET;
  });
});

describe("the relay without a token (allowlist)", () => {
  it("refuses wallet additions on their own: a bare memo or guard is not a Brace transaction", () => {
    const memo: Instruction = { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), data: new TextEncoder().encode("hi") };
    expect(() => inspectSigned(signed(wire([...computeBudgetIxs(1, 1), memo, lighthouseIx(market)])))).toThrow(/has none of their instructions/);
  });

  it("accepts Phantom's Lighthouse guards and refuses other programs, naming them", () => {
    const phantom = wire([...computeBudgetIxs(200_000, 5_000), phoenixIx(), lighthouseIx(market)]);
    expect(() => inspectSigned(signed(phantom))).not.toThrow();
    const transfer: Instruction = { programAddress: SYSTEM, accounts: [{ address: payer, role: AccountRole.WRITABLE_SIGNER }], data: new Uint8Array([2]) };
    expect(() => inspectSigned(signed(wire([phoenixIx(), transfer])))).toThrow(/calls another program \(1111…1111\)/);
  });
});

describe("decodeLookupTables", () => {
  it("reads addresses after the 56-byte header, only from lookup table accounts", () => {
    const addrBytes = (a: Address) => Buffer.from(getAddressEncoder().encode(a) as Uint8Array);
    const data = Buffer.concat([Buffer.alloc(56), addrBytes(market), addrBytes(vault)]).toString("base64");
    const out = decodeLookupTables(
      ["T1", "T2", "T3"],
      [
        { owner: "AddressLookupTab1e1111111111111111111111111", data: [data, "base64"] },
        { owner: "11111111111111111111111111111111", data: [data, "base64"] },
        null,
      ],
    );
    expect(out.get("T1")).toEqual([market, vault]);
    expect(out.has("T2")).toBe(false);
    expect(out.has("T3")).toBe(false);
  });
});
