import { instrument } from "@/lib/stats/counters";
import { parseAddress } from "@/lib/phoenix/address";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { listPlays, toJson } from "@/lib/timeout/server/arm";
import { timeoutNetwork } from "@/lib/timeout";

export const maxDuration = 15;

const limit = rateLimiter(60, 60_000);

/**
 * GET /api/timeout/plays?owner=<wallet>
 * The wallet's Timeout plays with their phase (waiting, due, done, expired)
 * on the configured network. One filtered getProgramAccounts call.
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) {
    return Response.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  const owner = parseAddress(new URL(request.url).searchParams.get("owner") ?? "");
  if (!owner) return Response.json({ error: "owner must be a wallet address." }, { status: 400 });
  try {
    const plays = await listPlays(owner);
    return Response.json(
      toJson({ network: timeoutNetwork().name, owner, plays }),
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    console.error("[timeout/plays]", e);
    return Response.json({ error: "Could not reach Solana. Try again in a moment." }, { status: 502 });
  }
}

export const GET = instrument("timeout/plays", handleGET);
