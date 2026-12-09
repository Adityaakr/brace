import { instrument } from "@/lib/stats/counters";
import { flight } from "@ellipsis-labs/rise";
import { flightEnabled, readTradeConfig } from "@/lib/trade/config";
import { getDefaultDeps, TradeError } from "@/lib/trade/server/build";
import { buildTokensOn, checkAgainstBuild, decodeLookupTables, relayMisconfigured } from "@/lib/trade/server/guard";
import { checkSignatures, inspectSigned, relayExtraPrograms, sendAndConfirm, sendViaPhoenixOnboarding } from "@/lib/trade/server/send";
import { getTransactionDecoder, getBase64Encoder } from "@solana/kit";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { noteSignature } from "@/lib/stats/usage";
import { timeoutNetwork } from "@/lib/timeout/network";
import { afterResponse, logRelayedPhoenix } from "@/lib/stats/relay";
import { count } from "@/lib/stats/counters";

export const maxDuration = 60;

const limit = rateLimiter(15, 60_000);
const config = readTradeConfig();
const extra = relayExtraPrograms({
  flightProgram: flightEnabled(config) ? (flight.FLIGHT_PROGRAM_ADDRESS as string) : null,
  timeoutVenue: timeoutNetwork().venueProgramId,
});

/**
 * POST /api/trade/send
 * Body: { transaction: base64 signed tx, lastValidBlockHeight: string, build?: buildToken }.
 * Relays a wallet-signed Brace transaction, rebroadcasts until it confirms or
 * its blockhash expires, and returns a TxStatus. Where this deployment
 * issues build tokens (BRACE_ATTEST_SECRET set), the token is required and the
 * signed bytes must be the transaction Brace built, less what the wallet may
 * add (priority fees, Lighthouse guards): lib/trade/server/guard.ts. Every
 * program must also be on the allowlist, which is the whole check where no
 * tokens are issued (local builds, CI).
 */
async function handlePOST(request: Request) {
  if (!limit(clientKey(request.headers))) {
    return Response.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  let body: { transaction?: unknown; lastValidBlockHeight?: unknown; relay?: unknown; build?: unknown; record?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  if (typeof body.transaction !== "string" || typeof body.lastValidBlockHeight !== "string" || !/^\d+$/.test(body.lastValidBlockHeight)) {
    return Response.json({ error: "transaction and lastValidBlockHeight are required." }, { status: 400 });
  }
  if (relayMisconfigured()) {
    console.error("[trade/send] BRACE_ATTEST_SECRET is missing or short in production: the relay refuses to send without build tokens");
    return Response.json({ error: "Brace cannot send transactions right now. Nothing was sent; try again later." }, { status: 503 });
  }
  if (body.build !== undefined && typeof body.build !== "string") {
    return Response.json({ error: "build must be the build token from /api/trade/build." }, { status: 400 });
  }
  try {
    const { signature } = inspectSigned(body.transaction, extra);
    await checkSignatures(body.transaction);
    let lastValidBlockHeight = BigInt(body.lastValidBlockHeight);
    let checkedFingerprint: string | null = null;
    if (typeof body.build !== "string" && buildTokensOn()) {
      // Only a page from before build tokens sends none: its next review would not either.
      throw new TradeError("This transaction came without Brace's build check, so it was not sent. Nothing was sent. Reload the page and review again.", 409, "build_required");
    }
    if (typeof body.build === "string") {
      const rpc = getDefaultDeps().rpc;
      const checked = await checkAgainstBuild(body.transaction, body.build, {
        extraPrograms: extra,
        relay: body.relay === "phoenix-onboard" ? "phoenix-onboard" : "brace",
        loadTables: async (tables) => {
          const r = await rpc.call<{ value: Array<{ owner: string; data: [string, string] } | null> }>("getMultipleAccounts", [tables, { encoding: "base64" }], { calls: 0 });
          return decodeLookupTables(tables, r.value);
        },
      });
      checkedFingerprint = checked.fingerprint;
      // The wallet set a fresh blockhash: it stays valid for about 150 blocks from now.
      if (checked.blockhashChanged) lastValidBlockHeight = BigInt(await rpc.call<number>("getBlockHeight", [{ commitment: "confirmed" }], { calls: 0 })) + 150n;
    }
    if (body.relay === "phoenix-onboard") {
      // The fee payer (first static key) is the trader authority being activated.
      const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(body.transaction)));
      const authority = Object.keys(tx.signatures)[0];
      const sig = await sendViaPhoenixOnboarding(config.phoenixApiUrl, body.transaction, authority);
      const status = await sendAndConfirm(getDefaultDeps().rpc, body.transaction, sig, { lastValidBlockHeight, broadcast: false });
      if (status.state === "confirmed") {
        noteSignature("phoenix", sig);
        logConfirmed(body, sig, body.transaction, checkedFingerprint, status.slot);
      }
      return Response.json(status, { headers: { "cache-control": "no-store" } });
    }
    const status = await sendAndConfirm(getDefaultDeps().rpc, body.transaction, signature, { lastValidBlockHeight });
    if (status.state === "confirmed") {
      noteSignature("phoenix", signature);
      logConfirmed(body, signature, body.transaction, checkedFingerprint, status.slot);
    }
    count("relay", `phoenix ${status.state}`);
    return Response.json(status, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof TradeError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
    console.error("[trade/send]", e);
    return Response.json({ error: "Could not reach Solana to send. Your wallet signed nothing new; try again." }, { status: 502 });
  }
}

/** Brace's trade log, after the response: the record tag the client sent back, checked against what confirmed (lib/stats/relay.ts). */
function logConfirmed(body: { record?: unknown }, signature: string, signedBase64: string, fingerprint: string | null, slot: number | null) {
  afterResponse(async () => {
    const rpc = getDefaultDeps().rpc;
    const r = await logRelayedPhoenix({
      tag: body.record,
      signature,
      signedBase64,
      fingerprint,
      slot,
      loadTables: async (tables) => {
        const res = await rpc.call<{ value: Array<{ owner: string; data: [string, string] } | null> }>("getMultipleAccounts", [tables, { encoding: "base64" }], { calls: 0 });
        return decodeLookupTables(tables, res.value);
      },
    });
    if (!r.logged && body.record !== undefined) console.warn("[trade/send] trade not logged:", r.reason);
  });
}

export const POST = instrument("trade/send", handlePOST);
