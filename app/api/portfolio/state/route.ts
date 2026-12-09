import { instrument } from "@/lib/stats/counters";
import { isAddress } from "@/lib/phoenix/address";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { traderStateCache } from "../../../_lib/traderState";

export const maxDuration = 15;

const limit = rateLimiter(30, 60_000);
const cache = traderStateCache();

/**
 * GET /api/portfolio/state?owner=<wallet>
 * Phoenix's raw trader state for one wallet, read by Brace's server: the
 * portfolio's second source when the trader's browser cannot reach Phoenix.
 * `{ state, fetchedAt, stale }`; `stale` marks the last good copy (at most
 * five minutes old) served while Phoenix is not answering. 502 when there is
 * no copy at all. Public data (any wallet's Phoenix account is on chain).
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) return Response.json({ error: "Too many requests." }, { status: 429 });
  const owner = new URL(request.url).searchParams.get("owner") ?? "";
  if (!isAddress(owner)) return Response.json({ error: "owner must be a wallet address." }, { status: 400 });
  const read = await cache.read(owner);
  if (!read) return Response.json({ error: "Phoenix is not answering Brace either. Try again in a moment." }, { status: 502, headers: { "cache-control": "no-store" } });
  return Response.json(read, { headers: { "cache-control": "no-store" } });
}

export const GET = instrument("portfolio/state", handleGET);
