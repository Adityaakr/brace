/**
 * Discover every active Phoenix trader, straight from chain state.
 *
 * Phoenix keeps a Global Trader Index (GTI): an on-chain red-black tree of all
 * active trader accounts. Its address is published by
 * `GET /v1/view/exchange/keys`. One `getMultipleAccounts` call returns the
 * whole tree (~29 KB today, 167 traders); a second call with a 32-byte
 * `dataSlice` at offset 56 of each trader account returns its owner wallet,
 * which is what `GET /v1/trader/state/{authority}` is keyed by.
 *
 * So the public board covers the whole exchange, not a hand-made seed list,
 * for 1 REST call + ceil(traders / 100) + 1 RPC calls.
 *
 * The tree walk is a minimal port of `decodeMultiArenaTree` from Ellipsis
 * Labs' `@ellipsis-labs/rise` SDK (MIT), reduced to what Brace needs: the
 * 32-byte trader key of each node. Porting it avoids pulling the SDK and
 * @solana/kit into the cron function.
 */
import { createHash } from "node:crypto";

import type { Address } from "@/lib/types";

import { fetchJson, type IoStats } from "./io";
import { PHOENIX_API } from "./realized";

export const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";
export const PHOENIX_PROGRAM = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
/** Byte offset of the owner wallet inside a Phoenix trader account. */
export const TRADER_AUTHORITY_OFFSET = 56;

const NODE_SIZE = 64;
const NODE_HEADER = 16;

const discriminant = (name: string): Uint8Array =>
  new Uint8Array(createHash("sha256").update(name).digest().subarray(0, 8));

export const GTI_HEADER_DISC = discriminant("account:global_trader_index");
export const GTI_ARENA_DISC = discriminant("account:global_trader_index_arena");

/**
 * Walk the GTI tree in order and return each node's 32-byte trader key.
 * `buffers` is the header account followed by every overflow arena, in order.
 * Throws on any structural inconsistency rather than returning partial data.
 */
export function decodeGtiTraderKeys(buffers: readonly Uint8Array[]): Uint8Array[] {
  const fail = (why: string): never => {
    throw new Error(`GlobalTraderIndex: ${why}`);
  };
  const first = buffers[0];
  if (!first || first.length < 96) return fail("header account must contain at least 96 bytes");
  const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const startsWith = (b: Uint8Array, d: Uint8Array) => d.every((x, i) => b[i] === x);
  if (!startsWith(first, GTI_HEADER_DISC)) return fail("incorrect header discriminant");
  const h = dv(first);
  const size = h.getUint32(48, true);
  const numArenas = h.getUint16(52, true);
  const perArena = h.getUint32(56, true);
  const bump = h.getUint32(60, true);
  const root = h.getUint32(80, true);
  if (numArenas !== buffers.length || perArena === 0 || bump === 0) return fail("invalid arena layout");
  const arenas = buffers.map((b, i) => {
    if (i > 0) {
      if (!startsWith(b, GTI_ARENA_DISC)) return fail(`arena ${i} discriminant`);
      if (dv(b).getUint16(8, true) !== i) return fail(`arena ${i} out of order`);
    }
    const arena = b.subarray(i === 0 ? 96 : 32);
    if (arena.length % NODE_SIZE !== 0) return fail(`arena ${i} has a partial node`);
    return arena;
  });
  const node = (ptr: number): Uint8Array => {
    if (ptr === 0 || ptr >= bump) return fail(`pointer ${ptr} out of range`);
    const arena = arenas[Math.floor((ptr - 1) / perArena)];
    const off = ((ptr - 1) % perArena) * NODE_SIZE;
    if (!arena || off + NODE_SIZE > arena.length) return fail(`pointer ${ptr} beyond arena`);
    return arena.subarray(off, off + NODE_SIZE);
  };
  const keys: Uint8Array[] = [];
  const seen = new Set<number>();
  const stack: number[] = [];
  let cur = root;
  while (cur !== 0 || stack.length > 0) {
    while (cur !== 0) {
      if (seen.has(cur) || seen.size >= size) return fail("cycle or size mismatch");
      seen.add(cur);
      stack.push(cur);
      cur = dv(node(cur)).getUint32(0, true); // left
    }
    const ptr = stack.pop() as number;
    const n = node(ptr);
    keys.push(n.subarray(NODE_HEADER, NODE_HEADER + 32));
    cur = dv(n).getUint32(4, true); // right
  }
  if (keys.length !== size) return fail("entry count does not match header");
  return keys;
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits: number[] = [];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i] as number;
    for (let j = 0; j < digits.length; j++) {
      carry += (digits[j] as number) << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i--) out += B58[digits[i] as number];
  return out;
}

interface RpcAccount {
  data: [string, string];
  owner: string;
}

async function rpc<T>(url: string, method: string, params: unknown[], stats?: IoStats, fetchImpl?: typeof fetch): Promise<T> {
  const res = await fetchJson<{ result?: T; error?: { message: string } }>(url, {
    stats,
    fetchImpl,
    timeoutMs: 10_000,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
    },
  });
  if (res.error || res.result === undefined) throw new Error(`RPC ${method}: ${res.error?.message ?? "no result"}`);
  return res.result;
}

export interface DiscoveryResult {
  traderAccounts: number;
  authorities: Address[];
  slot: number | null;
}

/**
 * All owner wallets with an active Phoenix trader account. Several trader
 * accounts (isolated subaccount PDAs) can share one owner; owners are
 * de-duplicated, so each wallet's state is fetched once.
 */
export async function discoverActiveAuthorities(
  opts: { rpcUrl?: string; stats?: IoStats; fetchImpl?: typeof fetch; phoenixBase?: string } = {},
): Promise<DiscoveryResult> {
  const rpcUrl = opts.rpcUrl ?? process.env.SOLANA_RPC_URL ?? DEFAULT_RPC;
  const keys = await fetchJson<{ globalTraderIndex?: string[] }>(
    `${opts.phoenixBase ?? PHOENIX_API}/v1/view/exchange/keys`,
    { stats: opts.stats, fetchImpl: opts.fetchImpl, init: { next: { revalidate: 3600 } } },
  );
  const gtiAddrs = keys.globalTraderIndex ?? [];
  if (gtiAddrs.length === 0) throw new Error("Phoenix exchange keys carry no globalTraderIndex address");
  const gti = await rpc<{ context: { slot: number }; value: Array<RpcAccount | null> }>(
    rpcUrl,
    "getMultipleAccounts",
    [gtiAddrs, { encoding: "base64" }],
    opts.stats,
    opts.fetchImpl,
  );
  const buffers = gti.value.map((v, i) => {
    if (!v) throw new Error(`GTI account ${gtiAddrs[i]} not found`);
    if (v.owner !== PHOENIX_PROGRAM) throw new Error(`GTI account ${gtiAddrs[i]} has unexpected owner ${v.owner}`);
    return new Uint8Array(Buffer.from(v.data[0], "base64"));
  });
  const traders = decodeGtiTraderKeys(buffers).map(base58);
  const owners = new Set<Address>();
  for (let i = 0; i < traders.length; i += 100) {
    const chunk = traders.slice(i, i + 100);
    const res = await rpc<{ value: Array<RpcAccount | null> }>(
      rpcUrl,
      "getMultipleAccounts",
      [chunk, { encoding: "base64", dataSlice: { offset: TRADER_AUTHORITY_OFFSET, length: 32 } }],
      opts.stats,
      opts.fetchImpl,
    );
    for (const v of res.value) {
      if (!v || v.owner !== PHOENIX_PROGRAM) continue;
      const b = Buffer.from(v.data[0], "base64");
      if (b.length === 32) owners.add(base58(new Uint8Array(b)));
    }
  }
  return { traderAccounts: traders.length, authorities: [...owners].sort(), slot: gti.context?.slot ?? null };
}
