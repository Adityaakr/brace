import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { BadRequest } from "@/lib/markets/validate";
import { world } from "@/lib/world/client";
import { parseTicker, worldErrorResponse } from "@/lib/world/route";
import { worldDepth } from "@/lib/world/view";

/**
 * GET /api/world/market/{ticker}/depth?outcome=yes|no: depth for one
 * outcome. World publishes only the top of its book, and its outcomes trade
 * against an AMM, so Brace prices five spends on World's Order API (quote
 * only, no wallet) and returns them as price levels. Cached 5 s per market.
 */
async function handleGET(req: NextRequest, ctx: RouteContext<"/api/world/market/[ticker]/depth">) {
  await connection();
  try {
    const ticker = parseTicker((await ctx.params).ticker);
    const o = req.nextUrl.searchParams.get("outcome") ?? "yes";
    if (o !== "yes" && o !== "no") throw new BadRequest("outcome must be yes or no");
    const depth = await worldDepth(ticker, o, world());
    return Response.json(depth, { headers: { "cache-control": "public, max-age=0, s-maxage=5, stale-while-revalidate=10" } });
  } catch (err) {
    return worldErrorResponse(err, "world-depth");
  }
}

export const GET = instrument("world/market/[ticker]/depth", handleGET);
