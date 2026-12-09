import { instrument } from "@/lib/stats/counters";
import { getDefaultDeps } from "@/lib/trade/server/build";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { count } from "@/lib/stats/counters";
import { reportTrade } from "@/lib/stats/report";

export const maxDuration = 60;

const limit = rateLimiter(30, 60_000);

/**
 * POST /api/trade/record  body: { signature, record }
 * For wallets that send a transaction themselves (sign-and-send), so the
 * trade still reaches Brace's internal log. `record` is the tag the build
 * returned. Nothing is logged on the client's word: Brace reads the
 * transaction back from chain and logs it only when it is confirmed, signed
 * by the tag's wallet and is exactly what Brace built (lib/stats/report.ts).
 * 200 { state: "confirmed" | "failed" }, 202 { state: "pending" } while the
 * cluster has not confirmed it (the reconcile job finishes it), 422 when it is
 * not a Brace transaction.
 */
async function handlePOST(request: Request) {
  if (!limit(clientKey(request.headers))) return Response.json({ error: "Too many requests." }, { status: 429 });
  let body: { signature?: unknown; record?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const out = await reportTrade(body, { rpc: getDefaultDeps().rpc });
  count("record", out.body.state);
  return Response.json(out.body, { status: out.status, headers: { "cache-control": "no-store" } });
}

export const POST = instrument("trade/record", handlePOST);
