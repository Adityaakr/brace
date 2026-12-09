import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { world } from "@/lib/world/client";
import { parseTicker, worldErrorResponse } from "@/lib/world/route";

/**
 * GET /api/world/event/{ticker}: one World event with its outcome brackets
 * (YES bid/ask/mid, volume, open interest), e.g. WXFEDTARGET-26DEC. Public
 * and identical for everyone, so the CDN holds it for 10 s.
 */
async function handleGET(_req: NextRequest, ctx: RouteContext<"/api/world/event/[ticker]">) {
  try {
    const ticker = parseTicker((await ctx.params).ticker);
    const event = await world().event(ticker);
    return Response.json({ event, at: Date.now() }, { headers: { "cache-control": "public, max-age=0, s-maxage=10, stale-while-revalidate=50" } });
  } catch (err) {
    return worldErrorResponse(err);
  }
}

export const GET = instrument("world/event/[ticker]", handleGET);
