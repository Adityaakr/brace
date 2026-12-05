/**
 * The client-safe half of Solana commitments: the canonical JSON form, the
 * hash and the memo format. The server commits with these and the receipt
 * page's Verify button recomputes with the same code in the browser.
 */

/**
 * Canonical JSON: object keys sorted (by UTF-16 code unit, as Array#sort
 * does), no whitespace, numbers as JSON.stringify writes them (the
 * ECMAScript shortest round-trip form, as in RFC 8785), non-finite numbers
 * and undefined array items as null, undefined object members dropped. For
 * Brace's data (ASCII keys, plain numbers and strings) this matches RFC 8785.
 */
export function canonicalJson(v: unknown): string {
  if (v === null) return "null";
  switch (typeof v) {
    case "number":
      return Number.isFinite(v) ? JSON.stringify(v) : "null";
    case "string":
    case "boolean":
      return JSON.stringify(v);
    case "bigint":
      throw new TypeError("canonicalJson: bigint is not JSON");
    case "object":
      break;
    default:
      return "null";
  }
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined || typeof x === "function" ? "null" : canonicalJson(x))).join(",")}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined && typeof o[k] !== "function")
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

/** SHA-256 of the UTF-8 bytes, lowercase hex. WebCrypto: Node 20+ and every browser. */
export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let out = "";
  for (const b of new Uint8Array(d)) out += b.toString(16).padStart(2, "0");
  return out;
}

const MEMO_PREFIX = "brace:quotes:v1";

/** The memo written on-chain: `brace:quotes:v1:<eventId>:<sha256 hex>`. */
export function memoFor(eventId: string, sha256: string): string {
  return `${MEMO_PREFIX}:${eventId}:${sha256}`;
}

export function parseMemo(memo: string): { eventId: string; sha256: string } | null {
  const m = /^brace:quotes:v1:([a-z0-9][a-z0-9-]*):([0-9a-f]{64})$/.exec(memo.trim());
  return m ? { eventId: m[1], sha256: m[2] } : null;
}

export function solscanTx(signature: string, cluster: "mainnet" | "devnet" | "testnet" = "mainnet"): string {
  return `https://solscan.io/tx/${signature}${cluster === "mainnet" ? "" : `?cluster=${cluster}`}`;
}

/**
 * Whether a commitment proves anything: confirmed in a block whose time is
 * before the release. Without the chain's block time, the time Brace saw it
 * confirmed stands in (it is never earlier than the block).
 */
export function landedBeforeRelease(k: { state: string; releaseAt: number; confirmedAt: number | null; blockTime?: number | null }): boolean {
  if (k.state !== "confirmed") return false;
  const at = k.blockTime ?? k.confirmedAt;
  return typeof at === "number" && at < k.releaseAt;
}
