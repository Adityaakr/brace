import { instrument } from "@/lib/stats/counters";
import { getTrades } from "@/lib/phoenix/marketdata";
import { HttpError } from "@/lib/receipts/io";
import { cacheHeaders, clientKey, error, json, preflight, rateLimiter } from "../../../_lib/http";

const limit = rateLimiter(240, 60_000);

/**
 * GET /api/v1/markets/{symbol}/trades?limit=100
 * Latest fills, newest first: price, size, USD notional, taker side, signature.
 */
async function handleGET(request: Request, ctx: RouteContext<"/api/v1/markets/[symbol]/trades">) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const symbol = (await ctx.params).symbol.toUpperCase();
  if (!/^[A-Z0-9]{1,16}$/.test(symbol)) return error(400, "invalid_symbol", "symbol must be a Phoenix market, e.g. SOL.");
  const n = Number(new URL(request.url).searchParams.get("limit") ?? 100);
  if (!(n >= 1 && n <= 1000)) return error(400, "invalid_limit", "limit must be 1–1000.");
  try {
    const trades = await getTrades(symbol, n);
    return json({ symbol, count: trades.length, trades }, { headers: cacheHeaders(2, 10) });
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return error(404, "unknown_market", `Phoenix has no ${symbol} market.`);
    return error(502, "upstream", "Phoenix did not return trades.", { "retry-after": "2" });
  }
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/markets/[symbol]/trades", handleGET);
