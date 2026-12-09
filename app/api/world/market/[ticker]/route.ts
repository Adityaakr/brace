import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { world } from "@/lib/world/client";
import { parseRoundSlug } from "@/lib/world/market";
import { parseTicker, worldErrorResponse } from "@/lib/world/route";
import { roundAsset } from "@/lib/world/updown";
import { liveRoundTicker, worldMarketView } from "@/lib/world/view";
import { WorldError } from "@/lib/world/client";

/**
 * GET /api/world/market/{ticker}: one World market as Brace's market view
 * shows it (rules, top of book for both outcomes, recent fills, history,
 * past rounds, sibling outcomes; for a round, the asset's Phoenix mark over
 * it). `{ticker}` is a World market ticker, or a rolling round slug such as
 * `sol-15m` that always means the open round. `?spot=0` skips the Phoenix
 * read (the view's periodic refresh). Public market data: 2 s at the edge.
 */
async function handleGET(req: NextRequest, ctx: RouteContext<"/api/world/market/[ticker]">) {
  await connection();
  try {
    const raw = decodeURIComponent((await ctx.params).ticker);
    const slug = parseRoundSlug(raw);
    let ticker: string;
    if (slug) {
      const asset = roundAsset(slug.asset);
      if (!asset || ![5, 15, 60].includes(slug.windowMin)) throw new WorldError("not-found", "World runs no such round.", 404);
      const live = await liveRoundTicker(asset, slug.windowMin, world());
      if (!live) throw new WorldError("not-found", "No round is open in that window right now: World lists the next one shortly before it opens.", 404);
      ticker = live;
    } else ticker = parseTicker(raw);
    const view = await worldMarketView(ticker, world(), { spot: req.nextUrl.searchParams.get("spot") !== "0" });
    return Response.json(view, { headers: { "cache-control": "public, max-age=0, s-maxage=2, stale-while-revalidate=4" } });
  } catch (err) {
    return worldErrorResponse(err, "world-market");
  }
}

export const GET = instrument("world/market/[ticker]", handleGET);
