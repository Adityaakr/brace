/**
 * "Brace built this": the relay's check that a signed transaction is the one
 * Brace built and the trader reviewed, allowing only what wallets add when
 * they sign.
 *
 * Wallets change transactions on the way through `signTransaction`: Phantom
 * adds Lighthouse guard assertions (instructions that fail the transaction if
 * the state changes differ from its preview), and several wallets add or
 * replace compute-budget instructions to set a priority fee. A relay that
 * compares bytes, or allowlists programs without knowing these, refuses real
 * wallets (inbox 011, Dec 8 2026: "Brace only relays Phoenix transactions it
 * built.").
 *
 * So the build returns a token: an HMAC, with the server's
 * BRACE_ATTEST_SECRET, over the fee payer and every instruction except the
 * ones wallets may add (program, every account, data). The relay recomputes it
 * from the signed bytes, minus wallet additions, and sends only on a match. A
 * changed Phoenix instruction, account or amount, another fee payer, or an
 * instruction from any other program is refused. Stateless: any serverless
 * instance can check any build, with nothing kept in memory or a database.
 *
 * Without BRACE_ATTEST_SECRET (local builds, CI) no token is issued and the
 * relay falls back to its program allowlist (lib/trade/server/send.ts).
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { getBase58Decoder, getBase58Encoder, getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import { TradeError } from "./errors";
import { ALLOWED_PROGRAMS, LIGHTHOUSE_PROGRAM, parseMessage, WALLET_ADDED_PROGRAMS, type ParsedMessage } from "./send";

const LOOKUP_TABLE_PROGRAM = "AddressLookupTab1e1111111111111111111111111";
/** Address lookup table account layout: a 56-byte header, then 32-byte addresses. */
const LOOKUP_TABLE_META = 56;

/** A review stays sendable this long (time to read it and approve in the wallet); past it the trader reviews again. */
export const BUILD_TOKEN_TTL_MS = 5 * 60_000;
const DOMAIN = "brace.trade.build.v1";

export interface ResolvedIx {
  program: string;
  accounts: string[];
  data: Uint8Array;
}

/** The parsed message of a base64 wire transaction (signed or not). */
export function messageOf(base64: string): ParsedMessage {
  let tx: ReturnType<ReturnType<typeof getTransactionDecoder>["decode"]>;
  try {
    tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(base64)));
  } catch {
    throw new TradeError("The signed transaction could not be decoded.");
  }
  return parseMessage(tx.messageBytes as unknown as Uint8Array);
}

/**
 * Every instruction with its accounts as addresses. A v0 message lists static
 * keys, then every lookup's writable addresses, then every lookup's readonly
 * ones; `tables` holds each lookup table's addresses.
 */
export function resolveInstructions(m: ParsedMessage, tables: ReadonlyMap<string, readonly string[]> = new Map()): ResolvedIx[] {
  const loaded: string[] = [];
  for (const kind of ["writable", "readonly"] as const) {
    for (const l of m.lookups) {
      const t = tables.get(l.table);
      for (const i of l[kind]) {
        const a = t?.[i];
        if (!a) throw new TradeError("The signed transaction loads an account Brace could not find. Review again; nothing was sent.", 409, "wallet_modified");
        loaded.push(a);
      }
    }
  }
  const all = [...m.keys, ...loaded];
  const at = (i: number) => {
    const a = all[i];
    if (a === undefined) throw new TradeError("The signed transaction could not be decoded.");
    return a;
  };
  return m.instructions.map((ix) => {
    // A program is always a static key: Solana refuses one loaded from a lookup table.
    const program = m.keys[ix.programIndex];
    if (program === undefined) throw new TradeError("The signed transaction could not be decoded.");
    return { program, accounts: ix.accountIndexes.map(at), data: ix.data };
  });
}

/** SHA-256 over the fee payer and every instruction a wallet may not add, in order. */
export function fingerprint(payer: string, ixs: readonly ResolvedIx[]): string {
  const h = createHash("sha256");
  const b58 = getBase58Encoder();
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  h.update(DOMAIN);
  h.update(b58.encode(payer) as Uint8Array);
  for (const ix of ixs) {
    if (WALLET_ADDED_PROGRAMS.has(ix.program)) continue;
    h.update(b58.encode(ix.program) as Uint8Array);
    h.update(u32(ix.accounts.length));
    for (const a of ix.accounts) h.update(b58.encode(a) as Uint8Array);
    h.update(u32(ix.data.length));
    h.update(ix.data);
  }
  return h.digest("base64url");
}

function secret(): string | null {
  const s = process.env.BRACE_ATTEST_SECRET;
  return s && s.length >= 16 ? s : null;
}

/** Whether this deployment issues build tokens (and so the relay requires one). */
export function buildTokensOn(): boolean {
  return secret() !== null;
}

/** Production must issue tokens: without the secret its relay would fall back to the allowlist alone. */
export function relayMisconfigured(): boolean {
  return process.env.VERCEL_ENV === "production" && !buildTokensOn();
}

/** Where the signed transaction goes, bound into the token so a build is sent only the way it was built for. */
export type RelayMode = "brace" | "phoenix-onboard";
const mac = (key: string, body: string) => createHmac("sha256", key).update(`${DOMAIN}|${body}`).digest("base64url");

interface TokenPayload {
  v: 1;
  /** Fee payer. */
  p: string;
  /** fingerprint() of the built transaction. */
  f: string;
  /** Recent blockhash it was built with. */
  b: string;
  /** Expiry, ms since epoch. */
  e: number;
  /** Relay mode. */
  r: RelayMode;
}

/** The token for a built (unsigned) transaction, or null when this deployment has no secret. */
export function issueBuildToken(base64: string, relay: RelayMode = "brace", now = Date.now()): string | null {
  const key = secret();
  if (!key) return null;
  const m = messageOf(base64);
  const payer = m.keys[0];
  if (!payer) throw new TradeError("The built transaction has no fee payer.");
  const ixs = resolveInstructions(m);
  // A token vouches for Brace's instructions; a build with none (only a fee) would vouch for whatever a wallet adds.
  if (!ixs.some((ix) => !WALLET_ADDED_PROGRAMS.has(ix.program))) {
    throw new TradeError("The built transaction has no Brace instruction.");
  }
  const payload: TokenPayload = { v: 1, p: payer, f: fingerprint(payer, ixs), b: m.blockhash, e: now + BUILD_TOKEN_TTL_MS, r: relay };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${mac(key, body)}`;
}

function readToken(token: string, now: number): TokenPayload {
  const key = secret();
  const notBuilt = () => new TradeError("Brace did not build this transaction, so it was not sent. Review again to build it fresh.", 403, "not_built");
  if (!key) throw notBuilt();
  const parts = token.split(".");
  const [body, sig] = parts;
  if (parts.length !== 2 || !body || !sig || token.length > 600) throw notBuilt();
  const want = Buffer.from(mac(key, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw notBuilt();
  let p: TokenPayload;
  try {
    p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TokenPayload;
  } catch {
    throw notBuilt();
  }
  if (p.v !== 1 || typeof p.p !== "string" || typeof p.f !== "string" || typeof p.e !== "number" || (p.r !== "brace" && p.r !== "phoenix-onboard")) throw notBuilt();
  if (now > p.e) throw new TradeError("This review is too old to send. Review again; nothing was sent.", 409, "build_expired");
  return p;
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** Read the address lists of lookup tables (one RPC call). Accounts not owned by the lookup table program are skipped. */
export type LoadTables = (tables: string[]) => Promise<Map<string, string[]>>;

/** Decode lookup table accounts as returned by getMultipleAccounts (base64). */
export function decodeLookupTables(
  tables: string[],
  value: ReadonlyArray<{ owner: string; data: [string, string] } | null>,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const b58 = getBase58Decoder();
  tables.forEach((t, i) => {
    const v = value[i];
    if (!v || v.owner !== LOOKUP_TABLE_PROGRAM) return;
    const data = Buffer.from(v.data[0], "base64");
    if (data.length < LOOKUP_TABLE_META || (data.length - LOOKUP_TABLE_META) % 32 !== 0) return;
    const addrs: string[] = [];
    for (let o = LOOKUP_TABLE_META; o < data.length; o += 32) addrs.push(b58.decode(new Uint8Array(data.subarray(o, o + 32))));
    out.set(t, addrs);
  });
  return out;
}

/**
 * Check a signed transaction against its build token. Allows what wallets add
 * (priority fees, Lighthouse guards, a fresh blockhash, lookup tables);
 * refuses any other change, in words the trader can act on.
 */
export async function checkAgainstBuild(
  signedBase64: string,
  token: string,
  opts: { loadTables?: LoadTables; now?: number; extraPrograms?: ReadonlySet<string>; relay?: RelayMode } = {},
): Promise<{ blockhashChanged: boolean; walletAdded: string[]; fingerprint: string }> {
  const p = readToken(token, opts.now ?? Date.now());
  if (p.r !== (opts.relay ?? "brace")) throw new TradeError("Brace did not build this transaction to be sent this way, so it was not sent. Review again.", 403, "not_built");
  const m = messageOf(signedBase64);
  if (m.keys[0] !== p.p) {
    throw new TradeError(
      "Your wallet changed who pays for this transaction, so Brace did not send it. Nothing was sent. Review again and approve it unchanged.",
      409,
      "wallet_modified",
    );
  }
  let tables = new Map<string, string[]>();
  if (m.lookups.length > 0) {
    if (!opts.loadTables) throw new TradeError("The signed transaction could not be checked. Review again; nothing was sent.", 409, "wallet_modified");
    tables = await opts.loadTables(m.lookups.map((l) => l.table));
  }
  const ixs = resolveInstructions(m, tables);
  if (fingerprint(p.p, ixs) !== p.f) {
    // Name an added program when there is one: it is the likeliest cause, and the one a trader can act on.
    const foreign = ixs
      .map((ix) => ix.program)
      .find((id) => !WALLET_ADDED_PROGRAMS.has(id) && !ALLOWED_PROGRAMS.has(id) && !opts.extraPrograms?.has(id));
    if (foreign) {
      console.warn("[trade/send] wallet added program", foreign);
      throw new TradeError(
        `Your wallet added an instruction Brace does not relay (program ${short(foreign)}), so nothing was sent. Review again; if it happens again, sign with another wallet or with email.`,
        409,
        "wallet_modified",
      );
    }
    throw new TradeError(
      "Your wallet changed this transaction: an instruction, account or amount differs from the one you reviewed, so Brace did not send it. Nothing was sent. Review again.",
      409,
      "wallet_modified",
    );
  }
  const walletAdded = [...new Set(ixs.map((ix) => ix.program).filter((id) => id === LIGHTHOUSE_PROGRAM))];
  return { blockhashChanged: m.blockhash !== p.b, walletAdded, fingerprint: p.f };
}

