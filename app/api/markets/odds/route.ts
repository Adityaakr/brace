import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { crowd } from "@/lib/crowd/service";
import { errorResponse } from "@/lib/markets/http-route";
import { eventOdds } from "@/lib/markets/service";
import { BadRequest, parseEventKind } from "@/lib/markets/validate";

/**
 * GET /api/markets/odds?kind=fomc&at=<release epoch ms>[&id=<slate event id>]
 * What the prediction market prices for one slate event. Public and
 * identical for everyone, so the CDN caches it for 15s.
 */
async function handleGET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams;
    const kind = parseEventKind(q.get("kind"));
    const at = Number(q.get("at"));
    if (!Number.isFinite(at) || at <= 0) throw new BadRequest("at must be the release time in epoch ms");
    const id = q.get("id")?.slice(0, 120) || `${kind}-${at}`;
    const odds = await eventOdds({ id, kind, releaseAt: at });
    // With no venue answering (Kalshi is off unless KALSHI_PUBLIC_DISPLAY=1), answer with the crowd's best source instead.
    const crowdOdds = odds ? [] : await crowd().forEvent({ kind, releaseAt: at });
    return Response.json(
      { odds, crowd: crowdOdds },
      { headers: { "cache-control": "public, max-age=0, s-maxage=15, stale-while-revalidate=45" } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}

export const GET = instrument("markets/odds", handleGET);
