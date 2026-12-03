import { earningsEvents, MACRO_EVENTS, upcomingEvents } from "@/lib/events";
import { getMarkets } from "@/lib/phoenix/markets";
import { cacheHeaders, json, preflight } from "../_lib/http";
import { wireEvent } from "../_lib/quote";

/**
 * GET /api/v1/events[?all=1]
 * The slate: upcoming macro releases plus equity-perp earnings from Phoenix.
 */
export async function GET(request: Request) {
  const all = new URL(request.url).searchParams.get("all") === "1";
  const now = Date.now();
  const markets = await getMarkets().catch(() => null);
  const defs = [...MACRO_EVENTS, ...(markets ? earningsEvents(markets.values(), now) : [])].sort(
    (a, b) => a.releaseAt - b.releaseAt,
  );
  const events = all ? defs : upcomingEvents(defs, now);
  return json({ events: events.map(wireEvent), asOf: new Date(now).toISOString() }, { headers: cacheHeaders(60, 600) });
}

export function OPTIONS() {
  return preflight();
}
