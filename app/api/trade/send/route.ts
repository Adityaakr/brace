import { flight } from "@ellipsis-labs/rise";
import { flightEnabled, readTradeConfig } from "@/lib/trade/config";
import { getDefaultDeps, TradeError } from "@/lib/trade/server/build";
import { inspectSigned, sendAndConfirm } from "@/lib/trade/server/send";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";

export const maxDuration = 60;

const limit = rateLimiter(15, 60_000);
const config = readTradeConfig();
const extra = new Set<string>(flightEnabled(config) ? [flight.FLIGHT_PROGRAM_ADDRESS as string] : []);

/**
 * POST /api/trade/send
 * Body: { transaction: base64 signed tx, lastValidBlockHeight: string }.
 * Relays a wallet-signed Brace transaction, rebroadcasts until it confirms or
 * its blockhash expires, and returns a TxStatus.
 */
export async function POST(request: Request) {
  if (!limit(clientKey(request.headers))) {
    return Response.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  let body: { transaction?: unknown; lastValidBlockHeight?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  if (typeof body.transaction !== "string" || typeof body.lastValidBlockHeight !== "string" || !/^\d+$/.test(body.lastValidBlockHeight)) {
    return Response.json({ error: "transaction and lastValidBlockHeight are required." }, { status: 400 });
  }
  try {
    const { signature } = inspectSigned(body.transaction, extra);
    const status = await sendAndConfirm(getDefaultDeps().rpc, body.transaction, signature, {
      lastValidBlockHeight: BigInt(body.lastValidBlockHeight),
    });
    return Response.json(status, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof TradeError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
    console.error("[trade/send]", e);
    return Response.json({ error: "Could not reach Solana to send. Your wallet signed nothing new; try again." }, { status: 502 });
  }
}
