import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { BadRequest } from "@/lib/markets/validate";
import { world } from "@/lib/world/client";
import { parseTicker, worldErrorResponse } from "@/lib/world/route";

const RANGES: Record<string, { ms: number; resolution: number }> = {
  "1d": { ms: 86_400_000, resolution: 15 },
  "7d": { ms: 7 * 86_400_000, resolution: 60 },
  "30d": { ms: 30 * 86_400_000, resolution: 300 },
};

/**
 * GET /api/world/history/{ticker}?range=1d|7d|30d: each bracket's YES
 * probability over time, from World's percentage-history endpoint.
 */
async function handleGET(req: NextRequest, ctx: RouteContext<"/api/world/history/[ticker]">) {
  try {
    const ticker = parseTicker((await ctx.params).ticker);
    const range = RANGES[req.nextUrl.searchParams.get("range") ?? "7d"];
    if (!range) throw new BadRequest("range must be 1d, 7d or 30d");
    // Align the window to the resolution so every visitor in a bucket shares one upstream read.
    const step = range.resolution * 60_000;
    const end = Math.ceil(Date.now() / step) * step;
    const history = await world().history(ticker, end - range.ms, end, range.resolution);
    return Response.json({ history }, { headers: { "cache-control": "public, max-age=0, s-maxage=60, stale-while-revalidate=240" } });
  } catch (err) {
    return worldErrorResponse(err);
  }
}

export const GET = instrument("world/history/[ticker]", handleGET);
