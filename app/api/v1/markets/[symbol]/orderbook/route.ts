import { instrument } from "@/lib/stats/counters";
import { getOrderbook } from "@/lib/phoenix/marketdata";
import { cacheHeaders, clientKey, error, json, preflight, rateLimiter } from "../../../_lib/http";

const limit = rateLimiter(240, 60_000);

/**
 * GET /api/v1/markets/{symbol}/orderbook?depth=50
 * L2 book: [price, size] levels best first, mid and spread. Cached 1.5 s;
 * if Phoenix throttles, the last good book (≤ 10 s old) is served.
 */
async function handleGET(request: Request, ctx: RouteContext<"/api/v1/markets/[symbol]/orderbook">) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const symbol = (await ctx.params).symbol.toUpperCase();
  if (!/^[A-Z0-9]{1,16}$/.test(symbol)) return error(400, "invalid_symbol", "symbol must be a Phoenix market, e.g. SOL.");
  const depth = Number(new URL(request.url).searchParams.get("depth") ?? 50);
  if (!(depth >= 1 && depth <= 500)) return error(400, "invalid_depth", "depth must be 1–500.");
  try {
    const book = await getOrderbook(symbol, depth);
    return json({ ...book, asOf: new Date(book.asOf).toISOString() }, { headers: cacheHeaders(1, 3) });
  } catch (err) {
    const m = err instanceof Error ? err.message : "";
    if (/HTTP 404/.test(m)) return error(404, "unknown_market", `Phoenix has no ${symbol} market.`);
    return error(502, "upstream", "Phoenix did not return the order book.", { "retry-after": "2" });
  }
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/markets/[symbol]/orderbook", handleGET);
