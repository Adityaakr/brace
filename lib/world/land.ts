/**
 * Landing a World order: check what the wallet signed before it goes to
 * World's Lander, then confirm it on Brace's own RPC (Lander only sends).
 * Server only.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { type Address, getBase58Decoder, getBase64Encoder, getPublicKeyFromAddress, getTransactionDecoder, type SignatureBytes, verifySignature } from "@solana/kit";
import { hmacToken } from "@/lib/markets/attest";
import { resolveInstructions, type LoadTables } from "@/lib/trade/server/guard";
import type { RpcClient, RpcMetrics } from "@/lib/trade/server/rpc";
import { parseMessage, WALLET_ADDED_PROGRAMS, type ParsedMessage } from "@/lib/trade/server/send";
import type { ConfirmState } from "./types";

const MAX_TX_BYTES = 1232;

export class LandError extends Error {
  constructor(
    message: string,
    /** "wallet-modified" when the wallet changed World's order in a way Brace does not relay: signing again may work. */
    readonly code: "bad-signed" | "wallet-modified" = "bad-signed",
  ) {
    super(message);
    this.name = "LandError";
  }
}

function decodeTx(base64: string, what: string) {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(getBase64Encoder().encode(base64));
  } catch {
    throw new LandError(`The ${what} transaction is not valid base64.`);
  }
  if (bytes.length === 0 || bytes.length > MAX_TX_BYTES) throw new LandError(`The ${what} transaction has a bad size.`);
  try {
    return getTransactionDecoder().decode(bytes);
  } catch {
    throw new LandError(`The ${what} transaction could not be decoded.`);
  }
}

/** The sha256 (base64url) of an unsigned order's message: what the order token and Brace's record tag bind. */
export function orderMessageHash(unsignedBase64: string): string {
  return msgHash(new Uint8Array(decodeTx(unsignedBase64, "order").messageBytes));
}

const msgHash = (messageBytes: Uint8Array) => createHash("sha256").update(messageBytes).digest("base64url");

/** Orders are good for two minutes; World's blockhash lasts about as long. */
export const ORDER_TOKEN_TTL_MS = 120_000;

/**
 * A token binding World's unsigned order to the wallet it was built for:
 * `<expiresAt>.<sha256 of the message>.<hmac>`. /submit relays only a
 * transaction whose message is byte-for-byte the one /order issued, so the
 * route cannot be used to push anything else through World's Lander under
 * Brace's key.
 */
export function orderToken(unsignedBase64: string, wallet: string, now = Date.now()): string {
  const tx = decodeTx(unsignedBase64, "order");
  const body = `${now + ORDER_TOKEN_TTL_MS}.${msgHash(new Uint8Array(tx.messageBytes))}`;
  return `${body}.${hmacToken(`world-order.${wallet}.${body}`)}`;
}

export interface InspectOptions {
  now?: number;
  /**
   * The unsigned order /order issued (base64), sent back by the browser. Its
   * message must hash to the token's, so it cannot be forged; with it a
   * signed message that differs only by what wallets add can be checked.
   */
  order?: string | null;
  /** Reads lookup tables (one RPC call), needed only when the wallet changed the message. */
  loadTables?: LoadTables;
}

export interface Inspected {
  /** The transaction id (first signature), or null while that slot is empty. */
  signature: string | null;
  missing: number;
  /** The wallet signed with another blockhash: the order's lastValidBlockHeight no longer applies. */
  blockhashChanged: boolean;
  /** What the wallet added or changed, in words ("a Lighthouse guard check"); empty when it signed World's bytes. */
  walletChanges: string[];
}

/**
 * Check what the wallet signed before it goes to World's Lander: the order
 * token is Brace's, unexpired and for this wallet; the message is the one
 * World built, or that order plus only what wallets add when they sign
 * (`walletChangesFrom`); the wallet's ed25519 signature over it verifies;
 * and only World's slot is still empty (Lander adds it). Returns the
 * transaction id (its first signature) so the client can confirm it even if
 * Lander's answer is lost.
 */
export async function inspectWorldSigned(base64: string, wallet: string, token: string, opts: InspectOptions | number = {}): Promise<Inspected> {
  const o: InspectOptions = typeof opts === "number" ? { now: opts } : opts;
  const now = o.now ?? Date.now();
  const tx = decodeTx(base64, "signed");
  const [exp, hash, mac] = token.split(".");
  if (!exp || !hash || !mac) throw new LandError("This order is not one Brace issued. Quote again.");
  const want = Buffer.from(hmacToken(`world-order.${wallet}.${exp}.${hash}`));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new LandError("This order is not one Brace issued for this wallet. Quote again.");
  if (!(Number(exp) > now)) throw new LandError("This order expired before it was sent. Nothing was spent; quote again.");
  const messageBytes = new Uint8Array(tx.messageBytes);
  let blockhashChanged = false;
  let walletChanges: string[] = [];
  if (msgHash(messageBytes) !== hash) {
    // The wallet changed the message. Relay it only when it is World's order plus what wallets add.
    if (!o.order) throw new LandError("Your wallet changed World's order before signing it, so Brace did not send it. Nothing was sent. Sign again.", "wallet-modified");
    const issued = new Uint8Array(decodeTx(o.order, "order").messageBytes);
    if (msgHash(issued) !== hash) throw new LandError("This order is not one Brace issued. Quote again.");
    ({ blockhashChanged, walletChanges } = await walletChangesFrom(issued, messageBytes, wallet, o.loadTables));
  }
  const entries = Object.entries(tx.signatures as Record<string, Uint8Array | null>);
  const isEmpty = (s: Uint8Array | null) => !s || s.every((b) => b === 0);
  const missing = entries.filter(([, s]) => isEmpty(s)).length;
  const mine = entries.find(([k]) => k === wallet);
  if (!mine) throw new LandError("This transaction is not for your wallet.");
  if (isEmpty(mine[1])) throw new LandError("Your wallet did not sign the transaction.");
  let valid = false;
  try {
    valid = await verifySignature(await getPublicKeyFromAddress(wallet as Address), mine[1] as SignatureBytes, messageBytes);
  } catch {
    valid = false;
  }
  if (!valid) throw new LandError("Your wallet's signature does not verify.");
  if (missing > 1) throw new LandError("The transaction is missing more than World's signature.");
  const first = entries[0]?.[1] ?? null;
  return { signature: first && !isEmpty(first) ? getBase58Decoder().decode(first) : null, missing, blockhashChanged, walletChanges };
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** The message header: [signers, readonly signers, readonly non-signers]. */
function header(msg: Uint8Array): [number, number, number] {
  const at = msg[0] & 0x80 ? 1 : 0;
  return [msg[at], msg[at + 1], msg[at + 2]];
}

/** Every account's write flag, by address (an account appears once in a message). */
function writable(m: ParsedMessage, h: [number, number, number], tables: ReadonlyMap<string, readonly string[]>): Map<string, boolean> {
  const [sig, roSig, roUnsigned] = h;
  const out = new Map<string, boolean>();
  m.keys.forEach((k, i) => out.set(k, i < sig ? i < sig - roSig : i < m.keys.length - roUnsigned));
  for (const kind of ["writable", "readonly"] as const) for (const l of m.lookups) for (const i of l[kind]) {
    const a = tables.get(l.table)?.[i];
    if (a) out.set(a, kind === "writable");
  }
  return out;
}

/**
 * The signed message against the one World built: the same signers in the
 * same slots (the wallet pays, World's Lander signs last), World's
 * instructions all there, in order and unchanged (program, every account and
 * its write flag, data), and nothing else but what wallets add when they
 * sign: compute-budget instructions (a priority fee), Phantom's Lighthouse
 * guard assertions and memos, none of which may name World's signer. A new
 * blockhash is allowed and reported. Anything else is refused in words, and
 * nothing is sent.
 */
export async function walletChangesFrom(
  issuedMsg: Uint8Array,
  signedMsg: Uint8Array,
  wallet: string,
  loadTables?: LoadTables,
): Promise<{ blockhashChanged: boolean; walletChanges: string[] }> {
  let a: ParsedMessage;
  let b: ParsedMessage;
  try {
    a = parseMessage(issuedMsg);
    b = parseMessage(signedMsg);
  } catch {
    throw new LandError("Your wallet returned a transaction Brace could not read, so nothing was sent. Sign again.", "wallet-modified");
  }
  const ha = header(issuedMsg);
  const hb = header(signedMsg);
  const signers = (m: ParsedMessage, h: [number, number, number]) => m.keys.slice(0, h[0]).join(",");
  if (a.version !== b.version || ha[0] !== hb[0] || ha[1] !== hb[1] || signers(a, ha) !== signers(b, hb)) {
    throw new LandError("Your wallet changed who signs or pays for World's order, so Brace did not send it. Nothing was sent. Sign again.", "wallet-modified");
  }
  let tables = new Map<string, string[]>();
  const wanted = [...new Set([...a.lookups, ...b.lookups].map((l) => l.table))];
  if (wanted.length) {
    if (!loadTables) throw new LandError("Your wallet changed World's order and Brace could not check the change, so nothing was sent. Sign again.", "wallet-modified");
    try {
      tables = await loadTables(wanted);
    } catch {
      throw new LandError("Brace could not check the change your wallet made to World's order, so nothing was sent. Sign again.", "wallet-modified");
    }
  }
  let ia: ReturnType<typeof resolveInstructions>;
  let ib: ReturnType<typeof resolveInstructions>;
  try {
    ia = resolveInstructions(a, tables);
    ib = resolveInstructions(b, tables);
  } catch {
    throw new LandError("Your wallet's transaction loads an account Brace could not find, so nothing was sent. Sign again.", "wallet-modified");
  }
  const wa = writable(a, ha, tables);
  const wb = writable(b, hb, tables);
  const worldSigners = new Set(a.keys.slice(0, ha[0]).filter((k) => k !== wallet));
  // World's own compute-budget instructions, left as they were, are not a change.
  const key = (ix: (typeof ia)[number]) => `${ix.program}|${ix.accounts.join(",")}|${Buffer.from(ix.data).toString("hex")}`;
  const kept = ia.filter((ix) => WALLET_ADDED_PROGRAMS.has(ix.program)).map(key);
  const added: string[] = [];
  for (const ix of ib) {
    const what = WALLET_ADDED_PROGRAMS.get(ix.program);
    if (!what) continue;
    if (ix.accounts.some((acc) => worldSigners.has(acc))) {
      throw new LandError("Your wallet added an instruction that uses World's signature, so Brace did not send it. Nothing was sent. Sign again.", "wallet-modified");
    }
    const at = kept.indexOf(key(ix));
    if (at >= 0) kept.splice(at, 1);
    else added.push(what);
  }
  const own = (ixs: typeof ia) => ixs.filter((ix) => !WALLET_ADDED_PROGRAMS.has(ix.program));
  const oa = own(ia);
  const ob = own(ib);
  const foreign = ob.find((ix) => !oa.some((x) => x.program === ix.program));
  if (foreign) {
    console.warn("[world submit] wallet added program", foreign.program);
    throw new LandError(
      `Your wallet added an instruction World's order does not allow (program ${short(foreign.program)}), so Brace did not send it. Nothing was sent. Sign again; if it happens again, use another wallet or sign in with email.`,
      "wallet-modified",
    );
  }
  const same =
    oa.length === ob.length &&
    oa.every((x, i) => {
      const y = ob[i];
      return (
        x.program === y.program &&
        x.accounts.length === y.accounts.length &&
        x.accounts.every((acc, j) => acc === y.accounts[j] && wa.get(acc) === wb.get(acc)) &&
        Buffer.from(x.data).equals(Buffer.from(y.data))
      );
    });
  if (!same) {
    throw new LandError("Your wallet changed World's order itself (an amount, account or instruction differs), so Brace did not send it. Nothing was sent. Sign again.", "wallet-modified");
  }
  const blockhashChanged = a.blockhash !== b.blockhash;
  // Name each kind of change once; a changed priority fee shows as "a priority fee" too.
  const walletChanges = [...new Set(added)];
  if (blockhashChanged) walletChanges.push("a newer blockhash");
  return { blockhashChanged, walletChanges };
}

export interface ConfirmResult {
  state: ConfirmState;
  slot: number | null;
  error: string | null;
}

/** One confirmation check: the signature's status, and expiry by block height. */
export async function confirmOnce(rpc: RpcClient, signature: string, lastValidBlockHeight: number | null, metrics?: RpcMetrics): Promise<ConfirmResult> {
  // Height before status: a transaction that lands between the two reads is then seen by the status read,
  // never reported expired by a height read taken after it landed.
  // A failed height read means "height unknown": it must never hide the status below.
  const h =
    lastValidBlockHeight !== null
      ? await rpc.call<number>("getBlockHeight", [{ commitment: "confirmed" }], metrics, { retries: 1, timeoutMs: 5_000 }).catch(() => null)
      : null;
  const r = await rpc.call<{ value: ({ slot: number; err: unknown; confirmationStatus: string | null } | null)[] }>(
    "getSignatureStatuses",
    // With history: a buy checked again minutes later ("Check again") must still find a landed transaction.
    [[signature], { searchTransactionHistory: true }],
    metrics,
    { retries: 1, timeoutMs: 5_000 },
  );
  const st = r.value[0];
  if (st?.err) return { state: "failed", slot: st.slot, error: describeErr(st.err) };
  if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return { state: "confirmed", slot: st.slot, error: null };
  // Seen in a block (even only "processed"): it can no longer expire, so only a transaction nobody has seen can.
  if (!st && h !== null && lastValidBlockHeight !== null) {
    if (h > lastValidBlockHeight) return { state: "expired", slot: null, error: "The transaction expired before it landed. Nothing was spent; quote again." };
  }
  return { state: "pending", slot: st?.slot ?? null, error: null };
}

function describeErr(err: unknown): string {
  const s = JSON.stringify(err, (_, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
  if (/InsufficientFunds|insufficient/i.test(s)) return "Not enough USDC (or SOL for fees) in the wallet.";
  if (/SlippageToleranceExceeded|0x1771|slippage/i.test(s)) return "World's price moved past your slippage; nothing was bought. Quote again.";
  return `The transaction failed on-chain: ${s.slice(0, 160)}`;
}
