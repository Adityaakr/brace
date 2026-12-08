import {
  AccountRole,
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  decompileTransactionMessage,
  generateKeyPair,
  getAddressFromPublicKey,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  partiallySignTransaction,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { WORLD_ORDER_TABLES, WORLD_ORDER_V0 } from "./__fixtures__/order-v0";
import { inspectWorldSigned, LandError, orderToken } from "./land";

/**
 * What wallets do to World's order when they sign, on a real order
 * (`__fixtures__/order-v0.ts`). Phantom recompiles the message to add
 * Lighthouse guard assertions; other wallets replace the priority fee or the
 * blockhash. Brace relays those. Anything that touches World's own
 * instructions, its signers or the fee payer is refused before Lander.
 */

const LANDER = "LanderCPY8SMqLtqft8QHJSWe1efUTo8BSsqyGM6jXA";
const LIGHTHOUSE = address("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const DFLOW = "DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH";

const sparse = (m: Record<number, string>) => {
  const a: Address[] = [];
  for (const [i, v] of Object.entries(m)) a[Number(i)] = address(v);
  return a;
};
const TABLES: Record<Address, Address[]> = Object.fromEntries(Object.entries(WORLD_ORDER_TABLES).map(([t, m]) => [address(t), sparse(m)]));
const loadTables = async (want: string[]) => new Map(want.filter((t) => t in TABLES).map((t) => [t, TABLES[t as Address] as string[]]));

const wire = (b64: string) => new Uint8Array(getBase64Encoder().encode(b64));
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** World's order for a test wallet: the real order with its fee payer (static key 0) swapped. */
async function worldOrder() {
  const kp = await generateKeyPair();
  const payer = await getAddressFromPublicKey(kp.publicKey);
  const w = wire(WORLD_ORDER_V0);
  // 2 empty signatures, then the v0 message: prefix byte, 3 header bytes, the key count, then key 0.
  const at = 1 + 2 * 64 + 1 + 3 + 1;
  w.set(Buffer.from(getAddressBytes(payer)), at);
  return { kp, payer, order: b64(w) };
}

function getAddressBytes(a: string): Uint8Array {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n;
  for (const c of a) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

type Msg = ReturnType<typeof decompileTransactionMessage>;

/** Sign as a wallet that rebuilds the message (as Phantom does to add Lighthouse): decompile, change, recompile with the tables, sign. */
async function walletSigns(order: string, kp: CryptoKeyPair, change: (m: Msg) => Msg = (m) => m) {
  const tx = getTransactionDecoder().decode(wire(order));
  const compiled = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  const msg = change(decompileTransactionMessage(compiled, { addressesByLookupTableAddress: TABLES }));
  const out = compileTransaction(compressTransactionMessageUsingAddressLookupTables(msg as Parameters<typeof compressTransactionMessageUsingAddressLookupTables>[0], TABLES) as never);
  return getBase64EncodedWireTransaction(await partiallySignTransaction([kp], out));
}

/** Sign World's bytes as they are. */
async function signsAsIs(order: string, kp: CryptoKeyPair) {
  const tx = getTransactionDecoder().decode(wire(order));
  return getBase64EncodedWireTransaction(await partiallySignTransaction([kp], tx));
}

const lighthouse = (payer: Address, extra: { address: Address; role: AccountRole }[] = []): Instruction => ({
  programAddress: LIGHTHOUSE,
  accounts: [{ address: payer, role: AccountRole.READONLY }, ...extra],
  // An AssertAccountInfo-shaped payload: Brace does not read it, Lighthouse checks it on chain.
  data: new Uint8Array([5, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]),
});

const ixsOf = (m: Msg): readonly Instruction[] => m.instructions as readonly Instruction[];
const withInstructions = (m: Msg, ixs: readonly Instruction[]): Msg => ({ ...m, instructions: ixs }) as unknown as Msg;
const replaceIx = (m: Msg, pick: (ix: Instruction) => boolean, next: (ix: Instruction) => Instruction): Msg =>
  withInstructions(
    m,
    ixsOf(m).map((ix) => (pick(ix) ? next(ix) : ix)),
  );

describe("World orders a wallet changed when it signed", () => {
  it("the real order is what Brace expects: wallet pays first, World's Lander signs last, compute budget, then DFlow", () => {
    const tx = getTransactionDecoder().decode(wire(WORLD_ORDER_V0));
    expect(Object.keys(tx.signatures).at(-1)).toBe(LANDER);
    const m = decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(tx.messageBytes), { addressesByLookupTableAddress: TABLES });
    expect(ixsOf(m).map((ix) => ix.programAddress)).toEqual([COMPUTE_BUDGET, COMPUTE_BUDGET, DFLOW]);
  });

  it("relays World's bytes signed as they are, with no lookup-table read", async () => {
    const { kp, payer, order } = await worldOrder();
    const signed = await signsAsIs(order, kp);
    const r = await inspectWorldSigned(signed, payer, orderToken(order, payer), { order, loadTables: async () => Promise.reject(new Error("not needed")) });
    expect(r).toMatchObject({ missing: 1, blockhashChanged: false, walletChanges: [] });
  });

  it("relays Phantom's Lighthouse guard added on a rebuilt message, and says so", async () => {
    const { kp, payer, order } = await worldOrder();
    const signed = await walletSigns(order, kp, (m) => appendTransactionMessageInstruction(lighthouse(payer), m as never) as never);
    const token = orderToken(order, payer);
    // Without the issued order (an older page) it cannot be checked: refused, with "sign again".
    await expect(inspectWorldSigned(signed, payer, token)).rejects.toMatchObject({ code: "wallet-modified" });
    const r = await inspectWorldSigned(signed, payer, token, { order, loadTables });
    expect(r).toMatchObject({ missing: 1, blockhashChanged: false, walletChanges: ["a Lighthouse guard check"] });
    // The wallet pays, so its signature is the transaction id the ticket confirms by.
    expect(r.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/);
  });

  it("relays a wallet's own priority fee and a newer blockhash", async () => {
    const { kp, payer, order } = await worldOrder();
    const token = orderToken(order, payer);
    const fee = await walletSigns(order, kp, (m) =>
      replaceIx(m, (ix) => ix.programAddress === COMPUTE_BUDGET && ix.data?.[0] === 3, (ix) => ({ ...ix, data: new Uint8Array([3, 0xe8, 3, 0, 0, 0, 0, 0, 0]) })),
    );
    expect(await inspectWorldSigned(fee, payer, token, { order, loadTables })).toMatchObject({ walletChanges: ["a priority fee"], blockhashChanged: false });
    const fresh = await walletSigns(order, kp, (m) =>
      setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash("4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM"), lastValidBlockHeight: 1n }, m as never) as never,
    );
    expect(await inspectWorldSigned(fresh, payer, token, { order, loadTables })).toMatchObject({ blockhashChanged: true, walletChanges: ["a newer blockhash"] });
  });

  it("refuses a change to World's instruction: its data, an account, or the instruction gone", async () => {
    const { kp, payer, order } = await worldOrder();
    const token = orderToken(order, payer);
    const data = await walletSigns(order, kp, (m) =>
      replaceIx(m, (ix) => ix.programAddress === DFLOW, (ix) => {
        const d = new Uint8Array(ix.data ?? []);
        d[12] ^= 0x01; // the amount
        return { ...ix, data: d };
      }),
    );
    await expect(inspectWorldSigned(data, payer, token, { order, loadTables })).rejects.toThrow(/changed World's order itself/);
    const account = await walletSigns(order, kp, (m) =>
      replaceIx(m, (ix) => ix.programAddress === DFLOW, (ix) => ({
        ...ix,
        // The first writable account that is not a signer (a token account the swap pays into, say).
        accounts: (() => {
          const at = ix.accounts?.findIndex((a) => a.role === AccountRole.WRITABLE) ?? -1;
          // A plain meta: a lookup meta would be recompiled from its table index, not its address.
          return ix.accounts?.map((a, i) => (i === at ? { address: address("So11111111111111111111111111111111111111112"), role: AccountRole.WRITABLE } : a));
        })(),
      })),
    );
    await expect(inspectWorldSigned(account, payer, token, { order, loadTables })).rejects.toThrow(/changed World's order itself/);
    const writable = await walletSigns(order, kp, (m) =>
      replaceIx(m, (ix) => ix.programAddress === DFLOW, (ix) => {
        const programs = new Set<string>([DFLOW, COMPUTE_BUDGET]);
        // A read-only account World passes (loaded from a table), made writable.
        const at = ix.accounts?.findIndex((a) => a.role === AccountRole.READONLY && !programs.has(a.address) && !a.address.startsWith("Token") && !a.address.startsWith("1111")) ?? -1;
        expect(at).toBeGreaterThanOrEqual(0);
        return { ...ix, accounts: ix.accounts?.map((a, i) => (i === at ? { address: a.address, role: AccountRole.WRITABLE } : a)) };
      }),
    );
    await expect(inspectWorldSigned(writable, payer, token, { order, loadTables })).rejects.toThrow(/changed World's order itself/);
    const gone = await walletSigns(order, kp, (m) => withInstructions(m, [...ixsOf(m).filter((ix) => ix.programAddress !== DFLOW), lighthouse(payer)]));
    await expect(inspectWorldSigned(gone, payer, token, { order, loadTables })).rejects.toMatchObject({ code: "wallet-modified" });
  });

  it("refuses another program, a guard that uses World's signature, and a changed signer set", async () => {
    const { kp, payer, order } = await worldOrder();
    const token = orderToken(order, payer);
    const transfer: Instruction = {
      programAddress: address("11111111111111111111111111111111"),
      accounts: [
        { address: payer, role: AccountRole.WRITABLE_SIGNER },
        { address: address("So11111111111111111111111111111111111111112"), role: AccountRole.WRITABLE },
      ],
      data: new Uint8Array([2, 0, 0, 0, 0, 0xe1, 0xf5, 0x05, 0, 0, 0, 0]),
    };
    const extra = await walletSigns(order, kp, (m) => appendTransactionMessageInstruction(transfer, m as never) as never);
    await expect(inspectWorldSigned(extra, payer, token, { order, loadTables })).rejects.toThrow(/does not allow \(program 1111…1111\)/);
    const usesLander = await walletSigns(order, kp, (m) =>
      appendTransactionMessageInstruction(lighthouse(payer, [{ address: address(LANDER), role: AccountRole.READONLY_SIGNER }]), m as never) as never,
    );
    await expect(inspectWorldSigned(usesLander, payer, token, { order, loadTables })).rejects.toThrow(/uses World's signature/);
    const other = await generateKeyPair();
    const otherAddr = await getAddressFromPublicKey(other.publicKey);
    const newSigner = await walletSigns(order, kp, (m) =>
      appendTransactionMessageInstruction(
        { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), accounts: [{ address: otherAddr, role: AccountRole.READONLY_SIGNER }], data: new Uint8Array([104, 105]) },
        m as never,
      ) as never,
    );
    await expect(inspectWorldSigned(newSigner, payer, token, { order, loadTables })).rejects.toThrow(/who signs or pays/);
    const payerSwap = await walletSigns(order, other, (m) => setTransactionMessageFeePayer(otherAddr, m as never) as never);
    await expect(inspectWorldSigned(payerSwap, payer, token, { order, loadTables })).rejects.toThrow(/who signs or pays/);
  });

  it("refuses an `order` the token does not bind, and a change it cannot check", async () => {
    const a = await worldOrder();
    const b = await worldOrder();
    const signed = await walletSigns(a.order, a.kp, (m) => appendTransactionMessageInstruction(lighthouse(a.payer), m as never) as never);
    const token = orderToken(a.order, a.payer);
    await expect(inspectWorldSigned(signed, a.payer, token, { order: b.order, loadTables })).rejects.toThrow(/not one Brace issued/);
    await expect(inspectWorldSigned(signed, a.payer, token, { order: a.order, loadTables: async () => new Map() })).rejects.toMatchObject({ code: "wallet-modified" });
    await expect(inspectWorldSigned(signed, a.payer, token, { order: a.order, loadTables: async () => Promise.reject(new Error("RPC down")) })).rejects.toBeInstanceOf(LandError);
    await expect(inspectWorldSigned(signed, a.payer, token, { order: a.order })).rejects.toMatchObject({ code: "wallet-modified" });
  });
});
