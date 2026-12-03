/** Absolute base URL for links in alerts (same rule as app/layout.tsx). */
export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  return (
    env.NEXT_PUBLIC_SITE_URL ??
    (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")
  ).replace(/\/+$/, "");
}

/** Per-instance fixed-window limiter for unauthenticated writes (subscribe). */
const hits = new Map<string, { n: number; until: number }>();
export function allow(key: string, limit = 10, windowMs = 10 * 60_000, now = Date.now()): boolean {
  const h = hits.get(key);
  if (!h || now > h.until) {
    if (hits.size > 5000) hits.clear();
    hits.set(key, { n: 1, until: now + windowMs });
    return true;
  }
  return ++h.n <= limit;
}
