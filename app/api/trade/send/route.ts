import { flight } from "@ellipsis-labs/rise";
import { flightEnabled, readTradeConfig } from "@/lib/trade/config";
import { getDefaultDeps, TradeError } from "@/lib/trade/server/build";
import { checkSignatures, inspectSigned, relayExtraPrograms, sendAndConfirm, sendViaPhoenixOnboarding } from "@/lib/trade/server/send";
import { getTransactionDecoder, getBase64Encoder } from "@solana/kit";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { noteSignature } from "@/lib/stats/usage";
import { timeoutNetwork } from "@/lib/timeout/network";

export const maxDuration = 60;

const limit = rateLimiter(15, 60_000);
const config = readTradeConfig();
const extra = relayExtraPrograms({
  flightProgram: flightEnabled(config) ? (flight.FLIGHT_PROGRAM_ADDRESS as string) : null,
  timeoutVenue: timeoutNetwork().venueProgramId,
});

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
  let body: { transaction?: unknown; lastValidBlockHeight?: unknown; relay?: unknown };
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
    await checkSignatures(body.transaction);
    const lastValidBlockHeight = BigInt(body.lastValidBlockHeight);
    if (body.relay === "phoenix-onboard") {
      // The fee payer (first static key) is the trader authority being activated.
      const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(body.transaction)));
      const authority = Object.keys(tx.signatures)[0];
      const sig = await sendViaPhoenixOnboarding(config.phoenixApiUrl, body.transaction, authority);
      const status = await sendAndConfirm(getDefaultDeps().rpc, body.transaction, sig, { lastValidBlockHeight, broadcast: false });
      if (status.state === "confirmed") noteSignature("phoenix", sig);
      return Response.json(status, { headers: { "cache-control": "no-store" } });
    }
    const status = await sendAndConfirm(getDefaultDeps().rpc, body.transaction, signature, { lastValidBlockHeight });
    if (status.state === "confirmed") noteSignature("phoenix", signature);
    return Response.json(status, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof TradeError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
    console.error("[trade/send]", e);
    return Response.json({ error: "Could not reach Solana to send. Your wallet signed nothing new; try again." }, { status: 502 });
  }
}
