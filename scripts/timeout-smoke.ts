/**
 * Timeout mainnet smoke test: one real play on a small open position,
 * arm -> cut -> restore -> close -> revoke, with every transaction simulated
 * first. See docs/TIMEOUT.md, "Mainnet test plan".
 *
 *   pnpm timeout:smoke                    # plan + simulate the arm tx, send nothing
 *   pnpm timeout:smoke --send             # run the whole play for real (~4 minutes)
 *
 * Env:
 *   SOLANA_RPC_URL        mainnet RPC (a private one is strongly advised)
 *   TEST_WALLET_KEYPAIR   the trader's keypair JSON; also keeps (pays tips to itself)
 *   SYMBOL                market with an open position (default SOL)
 *   SUBACCOUNT            Phoenix subaccount holding it (default: the first with SYMBOL)
 *   CUT_FRACTION          share of the position to cut, 0..1 (default 0.5)
 */
import { readFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { getAccount } from "@/lib/phoenix/trader";
import { readTradeConfig } from "@/lib/trade/config";
import { exchangeSnapshot, phoenix } from "@/lib/trade/server/phoenix";
import { createRpc } from "@/lib/trade/server/rpc";
import {
  buildArmInstructions,
  buildCancelInstruction,
  COMPUTE_UNIT_LIMITS,
  decodePlay,
  newPlayId,
  PlayStatus,
  priceToTicks,
  revokePermissionIx,
  sizeToLots,
  TIMEOUT_PROGRAM_ID,
  traderAccountAddress,
  Trigger,
  base64Decode,
} from "@/lib/timeout";
import { runKeeperRound } from "@/lib/timeout/server/keeper";
import { simulateThenSend } from "@/lib/timeout/server/tx";

const send = process.argv.includes("--send");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LEAD_SECS = 75; // cut opens this long after arming
const WINDOW_SECS = 90; // restore opens this long after the cut opens
const GRACE_SECS = 600;
const TIP = 10_000n;
const BOUND = 0.05; // worst price 5% through mark on either leg

function die(msg: string): never {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

async function main() {
  const path = process.env.TEST_WALLET_KEYPAIR ?? die("Set TEST_WALLET_KEYPAIR to the trader's keypair JSON.");
  const owner = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]));
  const symbol = (process.env.SYMBOL ?? "SOL").toUpperCase();
  const fraction = Math.min(1, Math.max(0.01, Number(process.env.CUT_FRACTION ?? 0.5)));
  const config = readTradeConfig();
  const rpc = createRpc(config.rpcUrl);
  console.log(`wallet ${owner.address}, ${symbol}, cut ${Math.round(fraction * 100)}%, ${send ? "SENDING" : "simulate only"}`);

  const program = await rpc.call<{ value: { executable: boolean } | null }>("getAccountInfo", [TIMEOUT_PROGRAM_ID, { encoding: "base64" }]);
  if (!program.value?.executable) {
    if (send) die(`Timeout program ${TIMEOUT_PROGRAM_ID} is not deployed on this cluster. Deploy it first (docs/TIMEOUT.md, step 2).`);
    console.log(`! program ${TIMEOUT_PROGRAM_ID} is not deployed yet: the arm simulation below will fail with that reason.`);
  }

  const snap = await exchangeSnapshot(phoenix(config));
  const market = snap.markets.find((m) => m.symbol.toUpperCase() === symbol || m.symbol.toUpperCase() === `${symbol}-PERP`);
  if (!market) die(`Phoenix has no ${symbol} market.`);
  const book = await getAccount(owner.address, { noResolve: true });
  const wantSub = process.env.SUBACCOUNT === undefined ? null : Number(process.env.SUBACCOUNT);
  const position = book.positions.find((p) => p.symbol.toUpperCase().startsWith(symbol) && (wantSub === null || p.subaccountIndex === wantSub));
  if (!position) die(`No open ${symbol} position on this wallet. Open a small one in the Phoenix app first.`);
  const lots = sizeToLots(position.size, market.baseLotsDecimals);
  const cutLots = BigInt(Math.max(1, Math.floor(Number(lots) * fraction)));
  const isLong = position.side === "long";
  const trader = await traderAccountAddress(owner.address, position.subaccountIndex);
  const units = { tickSize: market.tickSize, baseLotsDecimals: market.baseLotsDecimals };
  const cutLimit = priceToTicks(position.markPrice * (isLong ? 1 - BOUND : 1 + BOUND), units, isLong ? "ceil" : "floor");
  const restoreLimit = priceToTicks(position.markPrice * (isLong ? 1 + BOUND : 1 - BOUND), units, isLong ? "floor" : "ceil");
  const now = BigInt(Math.floor(Date.now() / 1000));
  const windowStart = now + BigInt(LEAD_SECS);
  const windowEnd = windowStart + BigInt(WINDOW_SECS);
  const playId = newPlayId();

  console.log(
    `position ${position.side} ${position.size} ${symbol} (${lots} lots) @ ~$${position.markPrice.toFixed(2)} in subaccount ${position.subaccountIndex}, trader ${trader}`,
  );
  console.log(`plan: cut ${cutLots} lots at ${new Date(Number(windowStart) * 1000).toISOString()}, restore from ${new Date(Number(windowEnd) * 1000).toISOString()}, bounds ±${BOUND * 100}%`);

  const { instructions, addresses } = await buildArmInstructions({
    owner: owner.address,
    traderAccount: trader,
    market: { symbol, assetId: market.assetId, orderbook: market.marketPubkey, spline: market.splinePubkey, tickSize: market.tickSize, baseLotsDecimals: market.baseLotsDecimals, takerFee: market.takerFee },
    playId,
    cutBaseLots: cutLots,
    restoreBaseLots: cutLots,
    windowStart,
    windowEnd,
    leadSecs: 0,
    restoreGraceSecs: GRACE_SECS,
    cutLimitTicks: cutLimit,
    restoreLimitTicks: restoreLimit,
    tipPerLegLamports: TIP,
    trigger: Trigger.Clock,
  });
  console.log(`play ${addresses.play}, delegate ${addresses.delegate}, permission ${addresses.permission}`);

  const fee = config.priorityFeeMicroLamports;
  const tx = (ixs: Parameters<typeof simulateThenSend>[0]["instructions"], cu: number) =>
    rpc.latestBlockhash().then((blockhash) =>
      simulateThenSend({ rpc, payer: owner, instructions: ixs, computeUnits: cu, priorityFeeMicroLamports: fee, blockhash, dryRun: !send }),
    );
  const balance0 = await rpc.call<{ value: number }>("getBalance", [owner.address]);

  const arm = await tx(instructions, COMPUTE_UNIT_LIMITS.arm);
  console.log(`arm: ${arm.state}${"reason" in arm ? `: ${arm.reason}` : ""}${"unitsConsumed" in arm ? ` (${arm.unitsConsumed} CU)` : ""}${"signature" in arm ? ` ${arm.signature}` : ""}`);
  if (arm.state !== "confirmed") {
    if (arm.state === "simulated") console.log("\nSimulation passed. Re-run with --send to run the play.");
    if (arm.state === "rejected") arm.logs.slice(-8).forEach((l) => console.log(`  ${l}`));
    process.exit(arm.state === "simulated" ? 0 : 1);
  }

  const keeperDeps = {
    rpc,
    keeper: owner,
    exchange: {
      globalConfig: snap.exchange.globalConfig,
      perpAssetMap: snap.exchange.perpAssetMap,
      globalTraderIndex: [...snap.exchange.globalTraderIndex],
      activeTraderBuffer: [...snap.exchange.activeTraderBuffer],
    },
    marketByOrderbook: () => ({ orderbook: market.marketPubkey, spline: market.splinePubkey }),
    dryRun: false,
    priorityFeeMicroLamports: fee,
    log: (l: string) => console.log(`  keeper: ${l}`),
  };

  // Crank until the play is restored or its restore deadline passes.
  const deadline = Number(windowEnd) + GRACE_SECS;
  for (;;) {
    const info = await rpc.call<{ value: { data: [string, string] } | null }>("getAccountInfo", [addresses.play, { encoding: "base64", commitment: "confirmed" }]);
    const play = info.value ? decodePlay(base64Decode(info.value.data[0])) : null;
    if (!play) {
      console.log("play account closed");
      break;
    }
    const label = { [PlayStatus.Armed]: "armed", [PlayStatus.Cut]: "cut", [PlayStatus.Restored]: "restored" }[play.status];
    console.log(`status ${label}: position at arm ${play.positionAtArm}, removed ${play.removedBaseLots}, restored ${play.restoredBaseLots}`);
    if (play.status === PlayStatus.Restored || Date.now() / 1000 > deadline) {
      if (play.status !== PlayStatus.Restored) {
        console.log("restore deadline passed; cancelling");
        await tx([buildCancelInstruction(owner.address, addresses.play)], COMPUTE_UNIT_LIMITS.cancel);
      }
      // One more round closes the finished play.
      await runKeeperRound({ ...keeperDeps, nowSecs: () => BigInt(Math.floor(Date.now() / 1000)) });
      break;
    }
    const round = await runKeeperRound(keeperDeps);
    for (const o of round.outcomes.filter((x) => x.play === addresses.play)) {
      console.log(`  ${o.kind}: ${o.state}${"reason" in o ? ` (${o.reason})` : ""}${"signature" in o && o.signature ? ` ${o.signature}` : ""}`);
    }
    await sleep(10_000);
  }

  const revoke = await tx([revokePermissionIx(owner.address, addresses.delegate, addresses.permission)], COMPUTE_UNIT_LIMITS.cancel);
  console.log(`revoke permission: ${revoke.state}${"signature" in revoke ? ` ${revoke.signature}` : ""}`);
  const balance1 = await rpc.call<{ value: number }>("getBalance", [owner.address]);
  console.log(`\nSOL spent (fees + permission rent; tips paid back to this wallet as keeper): ${((balance0.value - balance1.value) / 1e9).toFixed(6)}`);
}

main().catch((e: unknown) => die(e instanceof Error ? e.message : String(e)));
