import { instrument } from "@/lib/stats/counters";
import { Meter } from "@/lib/markets/metrics";
import { parseAddress } from "@/lib/phoenix/address";
import { MACRO_EVENTS } from "@/lib/events";
import { portfolio, VENUES, type Venue } from "@/lib/venues";
import { priceBook } from "@/lib/venues/odds";
import { cacheHeaders, clientKey, error, json, preflight, r, rateLimiter } from "../../_lib/http";

export const maxDuration = 20;
const limit = rateLimiter(60, 60_000);

/**
 * GET /api/v1/positions/{address}?venue=phoenix,jupiter-perps,pacifica,bulk,bullet
 * One wallet's open perp positions on every Solana venue Brace reads, in one
 * shape: { venue, symbol, side, sizeUsd, entry, mark, liq, leverage, marginMode }.
 * A venue that fails is reported in `venues[].error`; the rest still answer.
 * `liq` is null when the venue reports none (`liqNote` says why).
 * Every non-Phoenix position with a liquidation price carries `odds`: Brace's
 * engine through the next release that moves it, measured to the venue's own
 * level ({ eventId, distance, withEvent, quiet, hold }). Phoenix positions are
 * priced from their margin state at /api/v1/odds.
 * CDN-cached 15 s, like the Phoenix wallet route.
 */
async function handleGET(request: Request, ctx: { params: Promise<{ address: string }> }) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const address = parseAddress(decodeURIComponent((await ctx.params).address));
  if (!address) return error(400, "invalid_address", "Not a Solana address.");
  const v = new URL(request.url).searchParams.get("venue");
  const venues = v ? (v.split(",").map((s) => s.trim()) as Venue[]) : VENUES;
  const bad = venues.find((x) => !VENUES.includes(x));
  if (bad) return error(400, "invalid_venue", `venue must be among ${VENUES.join(", ")}.`);
  const meter = new Meter();
  const p = await portfolio(address, { venues, meter });
  const failed = p.venues.filter((s) => s.error).length;
  const now = Date.now();
  const priced = new Map(priceBook(p.positions.filter((x) => x.venue !== "phoenix"), MACRO_EVENTS, now).map((b) => [b.position.id, b]));
  const oddsOf = (id: string) => {
    const b = priced.get(id);
    if (!b?.odds || !b.event) return null;
    const o = b.odds;
    return { eventId: b.event.id, releaseAt: new Date(b.event.releaseAt).toISOString(), moved: o.moved, distance: r(o.distance, 5), withEvent: r(o.withEvent, 5), quiet: r(o.quiet, 6), hold: r(o.hold, 5) };
  };
  return json(
    {
      address,
      asOf: new Date(p.asOf).toISOString(),
      totalSizeUsd: r(p.totalSizeUsd, 2),
      venues: p.venues.map((s) => ({ venue: s.venue, empty: s.empty, equityUsd: s.equityUsd === null ? null : r(s.equityUsd, 2), positions: s.positions.length, error: s.error ?? null })),
      positions: p.positions.map((x) => ({
        ...x,
        sizeUsd: r(x.sizeUsd, 2),
        leverage: Number.isFinite(x.leverage) ? r(x.leverage, 3) : null,
        unrealizedPnl: x.unrealizedPnl === null ? null : r(x.unrealizedPnl, 2),
        ...(x.venue === "phoenix" ? {} : { odds: oddsOf(x.id) }),
      })),
      cost: meter.summary(),
    },
    { headers: failed ? cacheHeaders(5, 15) : cacheHeaders(15, 60) },
  );
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/positions/[address]", handleGET);
