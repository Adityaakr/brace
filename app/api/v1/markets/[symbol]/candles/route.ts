import { instrument } from "@/lib/stats/counters";
import { getCandles, MAX_CANDLES, TIMEFRAMES, type Timeframe } from "@/lib/phoenix/marketdata";
import { HttpError } from "@/lib/receipts/io";
import { cacheHeaders, clientKey, error, json, preflight, rateLimiter } from "../../../_lib/http";

const limit = rateLimiter(240, 60_000);
const SYMBOL = /^[A-Z0-9]{1,16}$/;

function time(v: string | null): number | undefined | null {
  if (v === null) return undefined;
  const t = /^\d+$/.test(v) ? Number(v) : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * GET /api/v1/markets/{symbol}/candles?timeframe=1m&limit=500[&from=&to=]
 * Trade and mark OHLC, volume and trade count per bar, oldest first.
 * Timeframes: 1s 5s 1m 5m 15m 30m 1h 4h 1d. Up to 10,000 bars.
 */
async function handleGET(request: Request, ctx: RouteContext<"/api/v1/markets/[symbol]/candles">) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const symbol = (await ctx.params).symbol.toUpperCase();
  if (!SYMBOL.test(symbol)) return error(400, "invalid_symbol", "symbol must be a Phoenix market, e.g. SOL.");
  const q = new URL(request.url).searchParams;
  const timeframe = (q.get("timeframe") ?? "1h") as Timeframe;
  if (!TIMEFRAMES.includes(timeframe)) return error(400, "invalid_timeframe", `timeframe must be one of ${TIMEFRAMES.join(", ")}.`);
  const from = time(q.get("from"));
  const to = time(q.get("to"));
  if (from === null || to === null) return error(400, "invalid_time", "from/to must be ISO dates or epoch ms.");
  const n = q.has("limit") ? Number(q.get("limit")) : undefined;
  if (n !== undefined && !(n >= 1 && n <= MAX_CANDLES)) return error(400, "invalid_limit", `limit must be 1–${MAX_CANDLES}.`);
  try {
    const candles = await getCandles(symbol, { timeframe, from, to, limit: n });
    const short = timeframe === "1s" || timeframe === "5s";
    return json({ symbol, timeframe, count: candles.length, candles }, { headers: short ? cacheHeaders(1, 5) : cacheHeaders(10, 60) });
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return error(404, "unknown_market", `Phoenix has no ${symbol} market.`);
    return error(502, "upstream", "Phoenix did not return candles.", { "retry-after": "2" });
  }
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/markets/[symbol]/candles", handleGET);
