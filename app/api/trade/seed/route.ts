import { instrument } from "@/lib/stats/counters";
import { allEvents, findEvent, upcomingEvents } from "@/lib/events";
import { getAccount, getMarkets } from "@/lib/phoenix";
import { isAddress } from "@/lib/phoenix/address";
import { flightEnabled, readTradeConfig } from "@/lib/trade/config";
import { findPosition, toTicketSeed } from "@/lib/trade/seed";
import { orderbook, solPrice } from "@/lib/trade/server/phoenix";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";

export const maxDuration = 20;

const limit = rateLimiter(60, 60_000);
const POS = /^[A-Za-z0-9]{1,16}-\d{1,3}$/;

/**
 * GET /api/trade/seed?authority=<wallet>&pos=<SYMBOL-subaccount>[&e=<eventId>]
 * Everything the Neutralize ticket needs to price Timeout, Shield, Hedge and
 * Floor for one live position (the same seed the /w/…/n/… page renders), so
 * the trade terminal can open it in a drawer without leaving the chart.
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) return Response.json({ error: "Too many requests." }, { status: 429 });
  const q = new URL(request.url).searchParams;
  const authority = q.get("authority") ?? "";
  const pos = q.get("pos") ?? "";
  if (!isAddress(authority)) return Response.json({ error: "authority must be a wallet address." }, { status: 400 });
  if (!POS.test(pos)) return Response.json({ error: "pos must look like SOL-0." }, { status: 400 });

  try {
    const now = Date.now();
    const config = readTradeConfig();
    const [account, markets] = await Promise.all([getAccount(authority), getMarkets()]);
    const position = findPosition(account, pos);
    if (!position) return Response.json({ error: "That position is closed." }, { status: 404 });
    const events = allEvents(markets.values(), now);
    const wanted = q.get("e");
    const event = (wanted ? findEvent(events, wanted) : undefined) ?? upcomingEvents(events, now)[0] ?? events.at(-1);
    if (!event) return Response.json({ error: "No upcoming release to price against." }, { status: 404 });
    const [book, solUsd] = await Promise.all([orderbook(config, position.symbol).catch(() => null), solPrice(config)]);
    const seed = toTicketSeed({
      account,
      position,
      event,
      takerFee: markets.get(position.symbol)?.takerFee ?? 0.00035,
      book,
      builderFeeBps: flightEnabled(config) ? config.builderFeeBps : 0,
      flightRouted: flightEnabled(config),
      defaultSlippageBps: config.defaultSlippageBps,
      maxSlippageBps: config.maxSlippageBps,
      solUsd,
      demo: false,
    });
    const upcoming = upcomingEvents(events, now)
      .filter((e, i) => i < 3 || e.releaseAt <= now + 14 * 86_400_000)
      .slice(0, 6)
      .map((e) => ({ id: e.id, short: e.short, releaseAt: e.releaseAt }));
    return Response.json({ seed, events: upcoming, now }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[trade/seed]", e);
    return Response.json({ error: "Could not reach Phoenix to price this position. Try again in a moment." }, { status: 502 });
  }
}

export const GET = instrument("trade/seed", handleGET);
