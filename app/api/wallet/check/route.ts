import { instrument } from "@/lib/stats/counters";
import { parseAddress } from "@/lib/phoenix/address";
import { getDefaultDeps, TradeError } from "@/lib/trade/server/build";
import { sendAndConfirm } from "@/lib/trade/server/send";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { buildWalletCheck, inspectSignedCheck } from "@/lib/wallet/check";

export const maxDuration = 60;

const limit = rateLimiter(10, 60_000);

/**
 * POST /api/wallet/check
 * The account menu's "Test signing": proves a wallet signs for Brace end to
 * end on this deployment's cluster (SOLANA_RPC_URL).
 * - `{ action: "build", owner }` → an unsigned, simulated transaction with one
 *   memo instruction, paid by `owner` (lib/wallet/check.ts).
 * - `{ action: "send", transaction, lastValidBlockHeight }` → relays that
 *   transaction once signed, only if it is a Brace wallet check, and returns
 *   a TxStatus.
 * It moves no funds; the wallet pays the network fee.
 */
async function handlePOST(request: Request) {
  if (!limit(clientKey(request.headers))) {
    return Response.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  let body: { action?: unknown; owner?: unknown; transaction?: unknown; lastValidBlockHeight?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const headers = { "cache-control": "no-store" };
  try {
    const { rpc } = getDefaultDeps();
    if (body.action === "build") {
      const owner = typeof body.owner === "string" ? parseAddress(body.owner) : null;
      if (!owner) return Response.json({ error: "owner must be a Solana address." }, { status: 400 });
      return Response.json(await buildWalletCheck(rpc, owner, Date.now()), { headers });
    }
    if (body.action === "send") {
      if (typeof body.transaction !== "string" || typeof body.lastValidBlockHeight !== "string" || !/^\d+$/.test(body.lastValidBlockHeight)) {
        return Response.json({ error: "transaction and lastValidBlockHeight are required." }, { status: 400 });
      }
      const { signature } = await inspectSignedCheck(body.transaction);
      const status = await sendAndConfirm(rpc, body.transaction, signature, { lastValidBlockHeight: BigInt(body.lastValidBlockHeight) });
      return Response.json(status, { headers });
    }
    return Response.json({ error: 'action must be "build" or "send".' }, { status: 400 });
  } catch (e) {
    if (e instanceof TradeError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
    console.error("[wallet/check]", e);
    return Response.json({ error: "Could not reach Solana. Try again in a moment." }, { status: 502 });
  }
}

export const POST = instrument("wallet/check", handlePOST);
