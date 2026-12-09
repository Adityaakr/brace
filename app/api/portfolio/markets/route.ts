import { instrument } from "@/lib/stats/counters";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { liveMarketsFor } from "../../../_lib/live";

export const maxDuration = 15;

const limit = rateLimiter(30, 60_000);
const SYMBOL = /^[A-Za-z0-9]{1,16}$/;

/**
 * GET /api/portfolio/markets?symbols=SOL,NVDA
 * Compact specs, asset classes and the next releases for markets the
 * portfolio page was not sent, so a position in one is priced instead of
 * hidden. `{ specs, classes, events, unknown }`.
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) return Response.json({ error: "Too many requests." }, { status: 429 });
  const raw = (new URL(request.url).searchParams.get("symbols") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const symbols = [...new Set(raw)].slice(0, 40);
  if (!symbols.length || !symbols.every((s) => SYMBOL.test(s))) return Response.json({ error: "symbols must be market symbols, comma separated." }, { status: 400 });
  try {
    const out = await liveMarketsFor(symbols, Date.now());
    return Response.json(out, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "Could not read Phoenix's markets." }, { status: 502 });
  }
}

export const GET = instrument("portfolio/markets", handleGET);
