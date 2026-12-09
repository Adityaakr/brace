import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { BadRequest } from "@/lib/markets/validate";
import { world } from "@/lib/world/client";
import { worldErrorResponse } from "@/lib/world/route";
import { roundAsset } from "@/lib/world/updown";

/**
 * GET /api/world/rounds?asset=SOL: World's open Up/Down round in each window
 * (5 min, 15 min, 1 hour) with its price to beat, top of book and Up odds.
 * The World card calls it when a round closes, to roll to the next one.
 * Public market data: cached at the edge for 2 s.
 */
async function handleGET(req: NextRequest) {
  await connection();
  try {
    const asset = roundAsset(req.nextUrl.searchParams.get("asset") ?? "");
    if (!asset) throw new BadRequest("asset must be one of SOL, BTC, ETH, HYPE, XRP");
    const board = await world().rounds(asset);
    return Response.json(board, { headers: { "cache-control": "public, max-age=0, s-maxage=2, stale-while-revalidate=4" } });
  } catch (err) {
    return worldErrorResponse(err, "world-rounds");
  }
}

export const GET = instrument("world/rounds", handleGET);
