/**
 * Program-derived addresses without a Solana SDK: SHA-256 from Web Crypto
 * (Node 20+, browsers, edge) and an ed25519 on-curve check in BigInt.
 * Results are memoised: PDAs are pure functions of their seeds.
 */
import { base58Encode, pubkeyBytes } from "./bytes";

const P = 2n ** 255n - 19n;
const D = mod(-121665n * inv(121666n));
const SQRT_M1 = pow(2n, (P - 1n) / 4n);
const PDA_MARKER = new TextEncoder().encode("ProgramDerivedAddress");

function mod(a: bigint): bigint {
  const r = a % P;
  return r >= 0n ? r : r + P;
}

function pow(base: bigint, exp: bigint): bigint {
  let result = 1n;
  let b = mod(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return result;
}

function inv(a: bigint): bigint {
  return pow(a, P - 2n);
}

/**
 * True when 32 bytes decompress to an ed25519 point (as curve25519-dalek's
 * `CompressedEdwardsY::decompress` decides), i.e. when they could be a
 * wallet key. A PDA must be off the curve.
 */
export function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
  y = mod(y);
  const y2 = (y * y) % P;
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  // x = u v^3 (u v^7)^((p-5)/8), then check v x^2 = ±u.
  const v3 = (v * v * v) % P;
  const v7 = (v3 * v3 * v) % P;
  let x = (u * v3 * pow(u * v7, (P - 5n) / 8n)) % P;
  const vx2 = (v * x * x) % P;
  if (vx2 === u) return true;
  if (vx2 === mod(-u)) {
    x = (x * SQRT_M1) % P;
    return true;
  }
  return false;
}

async function sha256(parts: Uint8Array[]): Promise<Uint8Array> {
  let len = 0;
  for (const p of parts) len += p.length;
  const buf = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", buf));
}

export type Seed = Uint8Array | string;

function seedBytes(seed: Seed): Uint8Array {
  return typeof seed === "string" ? new TextEncoder().encode(seed) : seed;
}

/** `create_program_address`: null when the hash lands on the curve. */
export async function createProgramAddress(seeds: Seed[], programId: string): Promise<string | null> {
  const bytes = seeds.map(seedBytes);
  for (const s of bytes) if (s.length > 32) throw new Error("seed longer than 32 bytes");
  const hash = await sha256([...bytes, pubkeyBytes(programId), PDA_MARKER]);
  return isOnCurve(hash) ? null : base58Encode(hash);
}

const cache = new Map<string, Promise<[string, number]>>();

/** `find_program_address`: the first off-curve bump from 255 down. */
export function findProgramAddress(seeds: Seed[], programId: string): Promise<[string, number]> {
  const key = `${programId}|${seeds.map((s) => (typeof s === "string" ? `s:${s}` : `b:${base58Encode(s)}`)).join("|")}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = (async (): Promise<[string, number]> => {
      for (let bump = 255; bump >= 0; bump--) {
        const address = await createProgramAddress([...seeds, Uint8Array.of(bump)], programId);
        if (address) return [address, bump];
      }
      throw new Error("no viable bump");
    })();
    cache.set(key, hit);
    if (cache.size > 4096) cache.delete(cache.keys().next().value as string);
  }
  return hit;
}
