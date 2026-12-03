import type { Address } from "@/lib/types";

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_MAP: Record<string, number> = Object.fromEntries(
  [...BASE58].map((c, i) => [c, i]),
);

/** Decoded byte length of a base58 string, or -1 when it is not base58. */
function base58ByteLength(s: string): number {
  const bytes: number[] = [];
  for (const ch of s) {
    const v = BASE58_MAP[ch];
    if (v === undefined) return -1;
    let carry = v;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leadingZeros = 0;
  while (leadingZeros < s.length && s[leadingZeros] === "1") leadingZeros++;
  return bytes.length + leadingZeros;
}

/** True when `s` is a base58 string that decodes to a 32-byte public key. */
export function isAddress(s: string): s is Address {
  if (s.length < 32 || s.length > 44) return false;
  return base58ByteLength(s) === 32;
}

/** Trim whitespace and validate; returns null for anything that is not a pubkey. */
export function parseAddress(input: string | null | undefined): Address | null {
  if (!input) return null;
  const s = input.trim();
  return isAddress(s) ? s : null;
}

/** "J7cQ…NbrH" style short form for display. */
export function shortAddress(a: Address, head = 4, tail = 4): string {
  return a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`;
}
