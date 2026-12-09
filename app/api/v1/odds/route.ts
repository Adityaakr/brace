import { instrument } from "@/lib/stats/counters";
import { classifySymbol } from "@/config/models";
import { eventMoves, findEvent, MACRO_EVENTS, upcomingEvents } from "@/lib/events";
import { getMarkets } from "@/lib/phoenix/markets";
import { getMarketStats } from "@/lib/phoenix/stats";
import { crowdLadders } from "../../../_lib/crowd";
import { liveVolFor } from "../../../_lib/vol";
import { cacheHeaders, clientKey, error, json, preflight, rateLimiter } from "../_lib/http";
import { quoteWhatIf } from "../_lib/quote";
import { noteQuotes } from "@/lib/stats/usage";

const limit = rateLimiter(120, 60_000);

/**
 * GET /api/v1/odds?symbol=SOL&side=long&leverage=20[&event=fed-2026-12-09][&price=64.8][&notional=10000]
 *
 * Liq odds for a hypothetical isolated position, three ways (docs/API.md):
 *  - holdThrough: from now to the end of the event's window, through every
 *    release on the way (the headline; badges use it)
 *  - window: the 90-minute release window; quiet: the same window, no release
 *  - crowd: what prediction-market price ladders imply for the same level
 *    and hold, with `disagreement` when model and crowd differ by over 2x
 * plus the highest leverage that keeps the odds under 1/5/10% through the
 * hold, a shock scenario, every model input and the model version. No wallet
 * needed: the calculator behind embeds.
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const q = new URL(request.url).searchParams;
  const symbol = (q.get("symbol") ?? "").toUpperCase();
  const side = q.get("side");
  const leverage = Number(q.get("leverage"));
  const price = q.has("price") ? Number(q.get("price")) : undefined;
  const notional = q.has("notional") ? Number(q.get("notional")) : undefined;
  if (!/^[A-Z0-9]{1,16}$/i.test(symbol)) return error(400, "invalid_symbol", "symbol is required, e.g. SOL.");
  if (side !== "long" && side !== "short") return error(400, "invalid_side", "side must be long or short.");
  if (!(leverage >= 1 && leverage <= 200)) return error(400, "invalid_leverage", "leverage must be between 1 and 200.");
  if (price !== undefined && !(price > 0)) return error(400, "invalid_price", "price must be positive.");
  if (notional !== undefined && !(notional > 0)) return error(400, "invalid_notional", "notional must be positive.");

  const now = Date.now();
  const markets = await getMarkets().catch(() => null);
  const info = markets?.get(symbol) ?? null;
  if (markets && !info) return error(404, "unknown_market", `Phoenix has no ${symbol} market.`);
  const market = info ?? { tiers: [], maintenanceFactor: 0.5, assetClass: classifySymbol(symbol) };
  const assetClass = market.assetClass ?? classifySymbol(symbol);

  const eventId = q.get("event");
  const moving = upcomingEvents(MACRO_EVENTS, now - 90 * 60_000).filter((e) => eventMoves(e, { symbol }, assetClass));
  const event = eventId ? findEvent(MACRO_EVENTS, eventId) : (moving[0] ?? upcomingEvents(MACRO_EVENTS, now)[0]);
  if (!event) return error(404, "unknown_event", eventId ? `No event ${eventId}.` : "No upcoming event on the slate.");

  const [vol, ladders, stats] = await Promise.all([
    liveVolFor(symbol, assetClass),
    crowdLadders(symbol).catch(() => []),
    getMarketStats().catch(() => null),
  ]);
  const spot = price ?? stats?.get(symbol)?.markPrice ?? vol.mark ?? null;
  const body = quoteWhatIf({ symbol, side, leverage, price: price ?? spot ?? undefined, notional }, market, event, { now, releases: moving, vol, ladders, spot });
  noteQuotes(1, now);
  return json({ event: { id: event.id, title: event.title, releaseAt: new Date(event.releaseAt).toISOString() }, ...body }, {
    headers: cacheHeaders(60, 300),
  });
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/odds", handleGET);
