import { classifySymbol } from "@/config/models";
import { findEvent, MACRO_EVENTS, upcomingEvents } from "@/lib/events";
import { getMarkets } from "@/lib/phoenix/markets";
import { cacheHeaders, clientKey, error, json, preflight, rateLimiter } from "../_lib/http";
import { quoteWhatIf } from "../_lib/quote";

const limit = rateLimiter(120, 60_000);

/**
 * GET /api/v1/odds?symbol=SOL&side=long&leverage=20[&event=jobs-2026-12-04][&price=64.8][&notional=10000]
 * Liq odds for a hypothetical isolated position through an event, the quiet
 * baseline, a shock scenario, and the highest leverage that keeps the odds
 * under 1% and 5%. No wallet needed: the calculator behind embeds.
 */
export async function GET(request: Request) {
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
  const eventId = q.get("event");
  const event = eventId ? findEvent(MACRO_EVENTS, eventId) : upcomingEvents(MACRO_EVENTS, now)[0];
  if (!event) return error(404, "unknown_event", eventId ? `No event ${eventId}.` : "No upcoming event on the slate.");

  const markets = await getMarkets().catch(() => null);
  const info = markets?.get(symbol) ?? null;
  if (markets && !info) return error(404, "unknown_market", `Phoenix has no ${symbol} market.`);
  const market = info ?? { tiers: [], maintenanceFactor: 0.5, assetClass: classifySymbol(symbol) };
  const body = quoteWhatIf({ symbol, side, leverage, price, notional }, market, event);
  return json({ event: { id: event.id, title: event.title, releaseAt: new Date(event.releaseAt).toISOString() }, ...body }, {
    headers: cacheHeaders(300, 3600),
  });
}

export function OPTIONS() {
  return preflight();
}
