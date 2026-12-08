/**
 * Residence attestation: the user states their country of residence once; we
 * keep it in a signed, HttpOnly cookie holding only the country code and the
 * time of the statement. No account, no server-side record.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { normCountry } from "./geo";

export const ATTEST_COOKIE = "brace_attest";
/** Re-ask after 30 days. */
export const ATTEST_MAX_AGE_S = 30 * 24 * 3600;

let devSecret: string | null = null;

/** Production without BRACE_ATTEST_SECRET: buys stay closed, and the ticket says why instead of "Something went wrong". */
export class AttestConfigError extends Error {
  constructor() {
    super("BRACE_ATTEST_SECRET must be set (16+ chars) in production");
    this.name = "AttestConfigError";
  }
}

function secret(): string {
  const s = process.env.BRACE_ATTEST_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === "production" && process.env.VERCEL_ENV === "production") {
    throw new AttestConfigError();
  }
  // Dev/preview: a per-process secret; attestations reset on restart, which is fine.
  devSecret ??= randomBytes(24).toString("hex");
  return devSecret;
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

/** HMAC-SHA256 (base64url) under the same server secret, for other short-lived server tokens (World order binding). */
export const hmacToken = sign;

export interface Attestation {
  country: string;
  /** When the user attested (epoch ms). */
  at: number;
}

export function encodeAttestation(a: Attestation): string {
  const payload = b64u(JSON.stringify({ c: a.country, t: a.at, v: 1 }));
  return `${payload}.${sign(payload)}`;
}

export function decodeAttestation(token: string | undefined | null, now = Date.now()): Attestation | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  let expected: string;
  try {
    expected = sign(payload);
  } catch {
    return null;
  }
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { c?: string; t?: number };
    const country = normCountry(o.c);
    if (!country || typeof o.t !== "number") return null;
    if (now - o.t > ATTEST_MAX_AGE_S * 1000 || o.t > now + 60_000) return null;
    return { country, at: o.t };
  } catch {
    return null;
  }
}
