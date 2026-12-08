/**
 * App wiring check for Timeout against a running Brace server (fork, devnet
 * or mainnet): arm through POST /api/timeout/arm, sign like a wallet would,
 * relay through POST /api/trade/send, watch GET /api/timeout/plays move
 * through its phases while a keeper cranks.
 *
 *   APP_URL=http://localhost:3000 TIMEOUT_VENUE=.fork/venue.json \
 *   TEST_WALLET_KEYPAIR=.fork/keys/owner.json KEEPER_KEYPAIR=.fork/keys/keeper.json \
 *   NEXT_PUBLIC_TIMEOUT_NETWORK=fork SOLANA_RPC_URL=http://127.0.0.1:8899 \
 *   pnpm exec tsx scripts/timeout-app-check.ts
 *
 * The server must run with the same SOLANA_RPC_URL, NEXT_PUBLIC_TIMEOUT_NETWORK
 * and TIMEOUT_VENUE_FILE (see docs/TIMEOUT.md, "Pointing the app at a network").
 */
import { readFileSync } from "node:fs";
import {
  createKeyPairSignerFromBytes,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  signTransaction,
} from "@solana/kit";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc } from "@/lib/trade/server/rpc";
import { explorerTx, priceToTicks } from "@/lib/timeout";
import { runKeeperRound } from "@/lib/timeout/server/keeper";

const APP = process.env.APP_URL ?? "http://localhost:3000";
const LEAD = Number(process.env.LEAD_SECS ?? 20);
const WINDOW = Number(process.env.WINDOW_SECS ?? 30);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(`${res.url}: ${res.status} ${body.error ?? ""}`);
  return body;
}

async function main() {
  const load = async (p: string | undefined) =>
    createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(p ?? "", "utf8")) as number[]));
  const owner = await load(process.env.TEST_WALLET_KEYPAIR);
  const keeper = await load(process.env.KEEPER_KEYPAIR ?? process.env.TEST_WALLET_KEYPAIR);
  const venue = JSON.parse(readFileSync(process.env.TIMEOUT_VENUE ?? "", "utf8")) as {
    exchange: Parameters<typeof runKeeperRound>[0]["exchange"];
    market: { symbol: string; orderbook: string; spline: string; tickSize: number; baseLotsDecimals: number };
    subaccountIndex: number;
    position: { baseLots: number; markPrice: number; side: "long" | "short" };
  };
  const lots = Math.abs(venue.position.baseLots);
  const cut = Math.max(1, Math.floor(lots / 2));
  const long = venue.position.side === "long";
  const mark = venue.position.markPrice;
  const now = Math.floor(Date.now() / 1000);

  const plays = async () =>
    json<{ network: string; plays: { address: string; phase: { phase: string } }[] }>(await fetch(`${APP}/api/timeout/plays?owner=${owner.address}`));
  const before = await plays();
  console.log(`app ${APP} on ${before.network}: ${before.plays.length} plays for ${owner.address}`);

  const built = await json<{
    transaction: string;
    /** Present where the app has BRACE_ATTEST_SECRET; the relay requires it there. */
    buildToken?: string;
    lastValidBlockHeight: string;
    simulation: { ok: boolean; error: string | null; unitsConsumed: number | null };
    addresses: { play: string };
    summary: string;
  }>(
    await fetch(`${APP}/api/timeout/arm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        owner: owner.address,
        symbol: venue.market.symbol,
        subaccountIndex: venue.subaccountIndex,
        cutBaseLots: String(cut),
        restoreBaseLots: String(cut),
        cutLimitTicks: priceToTicks(mark * (long ? 0.95 : 1.05), venue.market, long ? "ceil" : "floor").toString(),
        restoreLimitTicks: priceToTicks(mark * (long ? 1.05 : 0.95), venue.market, long ? "floor" : "ceil").toString(),
        windowStart: now + LEAD,
        windowEnd: now + LEAD + WINDOW,
        leadSecs: 0,
        restoreGraceSecs: 600,
        tipPerLegLamports: "10000",
      }),
    }),
  );
  console.log(`✓ /api/timeout/arm: simulated ${built.simulation.ok ? "ok" : built.simulation.error} (${built.simulation.unitsConsumed} CU)\n  ${built.summary}`);
  if (!built.simulation.ok) process.exit(1);

  // Sign exactly what the server built, as a wallet would.
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(built.transaction));
  const signed = await signTransaction([owner.keyPair], tx);
  const sent = await json<{ state: string; signature?: string; error?: string }>(
    await fetch(`${APP}/api/trade/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transaction: getBase64EncodedWireTransaction(signed), lastValidBlockHeight: built.lastValidBlockHeight, ...(built.buildToken ? { build: built.buildToken } : {}) }),
    }),
  );
  console.log(`${sent.state === "confirmed" ? "✓" : "✗"} /api/trade/send: ${sent.state}${sent.signature ? `\n  ${explorerTx(sent.signature)}` : ""}${sent.error ? ` ${sent.error}` : ""}`);
  if (sent.state !== "confirmed") process.exit(1);

  const rpc = createRpc(readTradeConfig().rpcUrl);
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    const p = (await plays()).plays.find((x) => x.address === built.addresses.play);
    const phase = p?.phase.phase ?? "closed";
    if (seen.at(-1) !== phase) {
      seen.push(phase);
      console.log(`✓ /api/timeout/plays: ${built.addresses.play} is ${phase}`);
    }
    if (phase === "done" || phase === "closed") break;
    await runKeeperRound({
      rpc,
      keeper,
      exchange: venue.exchange,
      marketByOrderbook: () => ({ orderbook: venue.market.orderbook, spline: venue.market.spline }),
      dryRun: false,
      closeFinished: false,
    });
    await sleep(3_000);
  }
  const ok = seen.includes("waiting-cut") && seen.includes("done");
  console.log(`\n${ok ? "PASS" : "FAIL"}: phases ${seen.join(" -> ")}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
