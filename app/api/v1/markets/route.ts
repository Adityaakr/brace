import { instrument } from "@/lib/stats/counters";
import { getMarketBoard } from "@/lib/phoenix/board";
import type { MarketBoardRow } from "@/lib/types";
import { cacheHeaders, clientKey, error, json, preflight, rateLimiter } from "../_lib/http";

const limit = rateLimiter(120, 60_000);
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);

function wireRow(row: MarketBoardRow) {
  return {
    ...row,
    stats: row.stats ? { ...row.stats, at: iso(row.stats.at) } : null,
    nextEvent: row.nextEvent ? { ...row.nextEvent, releaseAt: iso(row.nextEvent.releaseAt) } : null,
  };
}

/**
 * GET /api/v1/markets[?symbol=SOL][&class=crypto]
 * Every Phoenix market: tiers, fees, live mark / 24h change / open interest /
 * volume / funding, the next release that moves it, and Brace's liq odds for
 * isolated positions at 5x, 10x, 20x and max leverage through that release.
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const q = new URL(request.url).searchParams;
  const symbol = q.get("symbol")?.toUpperCase();
  const cls = q.get("class");
  const board = await getMarketBoard();
  let rows = board.rows;
  if (symbol) {
    rows = rows.filter((r) => r.symbol === symbol);
    if (!rows.length) return error(404, "unknown_market", `Phoenix has no ${symbol} market.`);
  }
  if (cls) rows = rows.filter((r) => r.assetClass === cls);
  return json(
    { asOf: iso(board.asOf), statsAt: iso(board.statsAt), statsAvailable: board.statsAt !== null, count: rows.length, markets: rows.map(wireRow) },
    { headers: board.statsAt === null ? cacheHeaders(5, 15) : cacheHeaders(15, 60) },
  );
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/markets", handleGET);
