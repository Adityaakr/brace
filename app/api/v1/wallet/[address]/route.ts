import { instrument } from "@/lib/stats/counters";
import { earningsBetween, MACRO_EVENTS, nearTermEvents, upcomingEvents } from "@/lib/events";
import { parseAddress } from "@/lib/phoenix/address";
import { getMarkets } from "@/lib/phoenix/markets";
import { getAccount } from "@/lib/phoenix/trader";
import { HttpError } from "@/lib/receipts/io";
import { cacheHeaders, clientKey, error, json, preflight, rateLimiter, r } from "../../_lib/http";
import { quoteAccount, wireEvent, wirePosition } from "../../_lib/quote";
import { noteWalletView } from "@/lib/stats/usage";

export const maxDuration = 20;
const limit = rateLimiter(60, 60_000);

/**
 * GET /api/v1/wallet/{address}
 * A Phoenix wallet's positions and modeled liq odds through every upcoming
 * event it is exposed to. Read-only, no auth, CORS open for embeds.
 * CDN-cached 15 s (Phoenix is hit at most once per wallet per 15 s).
 */
async function handleGET(request: Request, ctx: RouteContext<"/api/v1/wallet/[address]">) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const { address: raw } = await ctx.params;
  const address = parseAddress(decodeURIComponent(raw));
  if (!address) return error(400, "invalid_address", "Not a Solana address.");
  const now = Date.now();
  try {
    const [account, markets] = await Promise.all([getAccount(address), getMarkets().catch(() => null)]);
    const held = new Set(account.positions.map((p) => p.symbol));
    // ?events=all quotes every scheduled release (into 2028); default is the near-term slate.
    const all = new URL(request.url).searchParams.get("events") === "all";
    const horizon = now + (all ? 400 : 21) * 86_400_000;
    const earnings = markets ? earningsBetween(markets.values(), now - 86_400_000, horizon).filter((e) => e.symbol && held.has(e.symbol)) : [];
    const events = all ? upcomingEvents([...MACRO_EVENTS, ...earnings], now) : nearTermEvents([...MACRO_EVENTS, ...earnings], now);
    const odds = quoteAccount(account, events);
    if (!account.empty) noteWalletView(account.authority, odds.length, now);
    return json(
      {
        authority: account.authority,
        resolvedFrom: account.resolvedFrom ?? null,
        slot: account.slot,
        fetchedAt: new Date(account.fetchedAt).toISOString(),
        stale: account.stale ?? false,
        hasTraderAccount: !account.empty,
        totalEquity: r(account.totalEquity, 2),
        cross: account.cross,
        positions: account.positions.map(wirePosition),
        events: events.map(wireEvent),
        odds,
        model: "modeled: lognormal diffusion + one jump at the release; probability of touching the liquidation level",
      },
      { headers: account.stale ? cacheHeaders(5, 15) : cacheHeaders(15, 60) },
    );
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 0;
    return error(502, "upstream", status ? `Phoenix returned HTTP ${status}.` : "Phoenix did not answer in time.", {
      "retry-after": "5",
    });
  }
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/wallet/[address]", handleGET);
