import { instrument } from "@/lib/stats/counters";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { buildArmTransaction, parseArmRequest, TimeoutRequestError, toJson } from "@/lib/timeout/server/arm";
import { fingerprint, issueBuildToken, messageOf, resolveInstructions } from "@/lib/trade/server/guard";
import { issueTradeTag } from "@/lib/stats/trades";

export const maxDuration = 30;

const limit = rateLimiter(30, 60_000);

/**
 * POST /api/timeout/arm
 * Body: ArmRequest (numbers from the Timeout ticket). Returns an unsigned,
 * already-simulated transaction: Timeout arm + Phoenix permission grant, for
 * the owner's wallet to sign and send through /api/trade/send.
 * The cluster and venue follow SOLANA_RPC_URL and NEXT_PUBLIC_TIMEOUT_NETWORK.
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
  const req = parseArmRequest(body);
  if (typeof req === "string") return Response.json({ error: req }, { status: 400 });
  try {
    const built = toJson(await buildArmTransaction(req)) as { transaction: string };
    // The relay sends only what Brace built (lib/trade/server/guard.ts).
    const buildToken = issueBuildToken(built.transaction);
    // Brace's trade log (lib/stats/trades.ts): an arm moves no notional itself; its cut and restore are the keeper's orders.
    const m = messageOf(built.transaction);
    const record = issueTradeTag(req.owner, fingerprint(m.keys[0] ?? req.owner, resolveInstructions(m)), {
      venue: "phoenix",
      kind: "timeout",
      market: req.symbol,
      notional: 0,
      play: "timeout",
    });
    return Response.json({ ...built, ...(buildToken ? { buildToken } : {}), record }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof TimeoutRequestError) return Response.json({ error: e.message }, { status: e.status });
    console.error("[timeout/arm]", e);
    return Response.json({ error: "Could not reach Solana to build this transaction. Try again in a moment." }, { status: 502 });
  }
}

export const POST = instrument("timeout/arm", handlePOST);
