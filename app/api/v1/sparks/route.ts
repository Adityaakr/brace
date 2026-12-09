import { instrument } from "@/lib/stats/counters";
import { sparks } from "../../../_lib/spark";
import { cacheHeaders, error, json } from "../_lib/http";

const SYMBOL = /^[A-Za-z0-9._-]{1,24}$/;

/**
 * GET /api/v1/sparks?s=SOL,BTC,ETH
 * 24 hourly mark closes per symbol (oldest first) for table sparklines. Up to
 * 60 symbols per call; each symbol is cached five minutes across visitors,
 * and the response is CDN-cached for two.
 */
async function handleGET(request: Request) {
  const raw = new URL(request.url).searchParams.get("s") ?? "";
  const symbols = raw.split(",").map((x) => x.trim()).filter(Boolean);
  if (!symbols.length) return error(400, "missing_symbols", "Pass ?s=SOL,BTC.");
  if (symbols.length > 60 || symbols.some((x) => !SYMBOL.test(x))) return error(400, "invalid_symbols", "Up to 60 symbols, letters and digits only.");
  return json(await sparks(symbols.sort()), { headers: cacheHeaders(120, 600) });
}

export const GET = instrument("v1/sparks", handleGET);
