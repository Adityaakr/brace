/**
 * Who may read Brace's internal stats.
 *
 * - The JSON API (/api/admin/stats, /api/admin/volume) takes a bearer token:
 *   BRACE_ADMIN_TOKEN, CRON_SECRET or BRACE_SCHEDULER_SECRET (the cron
 *   secrets, lib/receipts/auth.ts), the same as the other admin endpoints.
 * - The dashboard (/stats/internal) takes a password: BRACE_STATS_PASSWORD,
 *   or any of those tokens. A correct one sets an HttpOnly, SameSite=Strict
 *   session cookie for 7 days, an HMAC over its expiry keyed by the
 *   configured secrets, so changing them signs every session out.
 * - With nothing configured, only local development is let in.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { authorized, cronSecrets, isLocalDev } from "@/lib/receipts/auth";

export const STATS_COOKIE = "brace_stats";
export const STATS_SESSION_S = 7 * 24 * 3600;

export function statsSecrets(env: Record<string, string | undefined> = process.env): string[] {
  return [env.BRACE_STATS_PASSWORD, env.BRACE_ADMIN_TOKEN, ...cronSecrets(env)].filter((s): s is string => typeof s === "string" && s.length >= 16);
}

/** The bearer check for the stats JSON API. */
export function statsApiAuthorized(header: string | null, env: Record<string, string | undefined> = process.env): boolean {
  return authorized(header, [env.BRACE_ADMIN_TOKEN, ...cronSecrets(env)], isLocalDev());
}

/** Constant-time: is `password` one of the configured secrets? */
export function passwordOk(password: unknown, secrets = statsSecrets()): boolean {
  if (typeof password !== "string" || !password) return false;
  const got = Buffer.from(password);
  let ok = false;
  for (const s of secrets) {
    const want = Buffer.from(s);
    if (want.length === got.length && timingSafeEqual(want, got)) ok = true;
  }
  return ok;
}

const keyOf = (secrets: string[]) => secrets.join("\u0000");
const mac = (secrets: string[], body: string) => createHmac("sha256", keyOf(secrets)).update(`brace.stats.session.${body}`).digest("base64url");

export function issueSession(now = Date.now(), secrets = statsSecrets()): string | null {
  if (!secrets.length) return null;
  const body = String(now + STATS_SESSION_S * 1000);
  return `${body}.${mac(secrets, body)}`;
}

export function sessionOk(cookie: string | undefined | null, now = Date.now(), secrets = statsSecrets()): boolean {
  if (!secrets.length) return isLocalDev();
  if (!cookie) return false;
  const [body, sig] = cookie.split(".");
  if (!body || !sig || !/^\d+$/.test(body) || Number(body) < now) return false;
  const want = Buffer.from(mac(secrets, body));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
