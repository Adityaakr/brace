import { timingSafeEqual } from "node:crypto";

/**
 * Bearer-token check for the cron and admin endpoints. Vercel Cron sends
 * `Authorization: Bearer $CRON_SECRET`; the admin trigger accepts
 * `BRACE_ADMIN_TOKEN` (or the cron secret). With no secret configured the
 * endpoints refuse every request, except in local development.
 */
export function authorized(header: string | null, secrets: Array<string | undefined>, allowUnconfigured = false): boolean {
  const configured = secrets.filter((s): s is string => typeof s === "string" && s.length >= 16);
  if (configured.length === 0) return allowUnconfigured;
  const m = /^Bearer\s+(.+)$/i.exec(header ?? "");
  if (!m) return false;
  const got = Buffer.from(m[1] as string);
  return configured.some((s) => {
    const want = Buffer.from(s);
    return want.length === got.length && timingSafeEqual(want, got);
  });
}

export const isLocalDev = () => process.env.NODE_ENV !== "production" && !process.env.VERCEL;

/**
 * Secrets the /api/cron/* routes accept: Vercel Cron's `CRON_SECRET`, and
 * `BRACE_SCHEDULER_SECRET` for the external scheduler (the Railway cron
 * service in project brace-storage, docs/RECEIPTS.md#triggers), so that
 * caller never needs the secret Vercel and GitHub hold.
 */
export const cronSecrets = (env: Record<string, string | undefined> = process.env) => [env.CRON_SECRET, env.BRACE_SCHEDULER_SECRET];
