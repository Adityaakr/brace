import { instrument } from "@/lib/stats/counters";
import { buildTransaction, TradeError } from "@/lib/trade/server/build";
import { clientKey, parseBuildRequest, rateLimiter } from "@/lib/trade/server/validate";

export const maxDuration = 30;

const limit = rateLimiter(40, 60_000);

/**
 * POST /api/trade/build
 * Body: BuildRequest. Returns BuildResult: an unsigned, already-simulated v0
 * transaction for the caller's own wallet to sign. Never signs anything.
 */
async function handlePOST(request: Request) {
  if (!limit(clientKey(request.headers))) {
    return Response.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const req = parseBuildRequest(body);
  if (typeof req === "string") return Response.json({ error: req }, { status: 400 });
  try {
    const result = await buildTransaction(req);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof TradeError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
    console.error("[trade/build]", e);
    return Response.json(
      { error: "Could not reach Phoenix or Solana to build this transaction. Try again in a moment.", code: "upstream" },
      { status: 502 },
    );
  }
}

export const POST = instrument("trade/build", handlePOST);
