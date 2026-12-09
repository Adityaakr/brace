import { instrument } from "@/lib/stats/counters";
import { parseAddress } from "@/lib/phoenix/address";
import { predictionSource } from "@/lib/venues/prediction";
import { cacheHeaders, clientKey, error, json, preflight, r, rateLimiter } from "../../_lib/http";

// Jupiter's prediction API refuses US and South Korean IPs: this function is
// pinned to Frankfurt (fra1) in vercel.json (`functions`), since Next 16.5
// deprecates the preferredRegion segment config.
export const maxDuration = 15;
const limit = rateLimiter(60, 60_000);

/**
 * GET /api/v1/predictions/{address}
 * A wallet's Solana prediction positions (Jupiter prediction markets): event,
 * outcome, side, contracts, entry and current price, value, payout, status,
 * and `calendarKind` when the event is a Brace calendar event (fomc/cpi/jobs).
 */
async function handleGET(request: Request, ctx: { params: Promise<{ address: string }> }) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const address = parseAddress(decodeURIComponent((await ctx.params).address));
  if (!address) return error(400, "invalid_address", "Not a Solana address.");
  const s = await predictionSource().positions(address);
  if (s.error && s.geoBlocked) return error(503, "geo_blocked", "Jupiter's prediction API refused this region.", { "retry-after": "60" });
  if (s.error) return error(502, "upstream", "Jupiter's prediction API did not answer.", { "retry-after": "5" });
  return json(
    {
      address,
      asOf: new Date(s.asOf).toISOString(),
      source: "jupiter-prediction",
      openValueUsd: r(s.openValueUsd, 2),
      positions: s.positions.map((p) => ({ ...p, closesAt: p.closesAt ? new Date(p.closesAt).toISOString() : null })),
    },
    { headers: cacheHeaders(15, 60) },
  );
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/predictions/[address]", handleGET);
