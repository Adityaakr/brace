/**
 * Shared helpers for the public read-only API (/api/v1/*): CORS for embeds,
 * CDN cache headers, a per-instance rate limiter and consistent errors.
 */
export const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

/** Cache at Vercel's CDN: fresh for `sMaxAge` s, then serve stale while revalidating. */
export function cacheHeaders(sMaxAge: number, swr = sMaxAge * 4): Record<string, string> {
  return { "cache-control": `public, max-age=0, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}` };
}

export function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(body, { status: init.status ?? 200, headers: { ...CORS, ...init.headers } });
}

export function error(status: number, code: string, message: string, extra: Record<string, string> = {}): Response {
  return json({ error: { code, message } }, { status, headers: { "cache-control": "no-store", ...extra } });
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

/** Fixed-window limiter per client key; fine for one instance, the CDN absorbs the rest. */
export function rateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string): boolean => {
    const t = now();
    const h = hits.get(key);
    if (!h || t >= h.reset) {
      if (hits.size > 10_000) hits.clear();
      hits.set(key, { n: 1, reset: t + windowMs });
      return true;
    }
    h.n++;
    return h.n <= limit;
  };
}

export function clientKey(headers: Headers): string {
  return headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
}

/** Round probabilities and prices for the wire (stable, compact JSON). */
export function r(x: number, digits = 6): number {
  if (!Number.isFinite(x)) return x;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}
