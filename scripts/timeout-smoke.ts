/**
 * Timeout end-to-end run: the docs/TIMEOUT.md test plan as one command.
 * Runs unchanged on mainnet, on a mainnet-binary fork, or on devnet's stub venue.
 *
 *   pnpm timeout:smoke                 # plan + simulate the arm tx, send nothing
 *   pnpm timeout:smoke --send          # run it: arm (grant), keeper cut, bounded
 *                                      #   restore, close, revoke, then path B
 *
 * Venue (where the market and the position come from):
 *   TIMEOUT_VENUE=<venue.json>  a manifest (fork: scripts/timeout-fork.sh writes
 *                               one; devnet: scripts/timeout-devnet.ts)
 *   unset                       mainnet: Phoenix API + the wallet's open position
 *
 * Env: SOLANA_RPC_URL, TEST_WALLET_KEYPAIR (trader), KEEPER_KEYPAIR (default:
 * the trader), SYMBOL (SOL), CUT_FRACTION (0.5), LEAD_SECS (75),
 * WINDOW_SECS (90), PATH_B (1 on a venue manifest, else 0), OUT (summary JSON).
 *
 * Every transaction is simulated before it is sent. Positions are checked
 * on-chain with Timeout's own `guard` instruction (simulated, never sent), so
 * the run needs no Phoenix decoder and trusts no API for the result.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes, generateKeyPairSigner, type KeyPairSigner } from "@solana/kit";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc, type RpcClient } from "@/lib/trade/server/rpc";
import { sendAndConfirm } from "@/lib/trade/server/send";
import {
  base64Decode,
  buildArmInstructions,
  buildCancelInstruction,
  buildGuardInstruction,
  COMPUTE_UNIT_LIMITS,
  createNonceAccountIxs,
  decodePlay,
  newPlayId,
  PlayStatus,
  presignedReduceInstructions,
  priceToTicks,
  rentExemptLamports,
  revokePermissionIx,
  sizeToLots,
  TIMEOUT_PROGRAM_ID,
  traderAccountAddress,
  Trigger,
  withdrawNonceIx,
  type PhoenixExchangeKeys,
  type PhoenixMarketKeys,
  type TxInstruction,
} from "@/lib/timeout";
import { runKeeperRound } from "@/lib/timeout/server/keeper";
import { simulateThenSend, signTransaction, simulateWire } from "@/lib/timeout/server/tx";

const send = process.argv.includes("--send");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowSecs = () => BigInt(Math.floor(Date.now() / 1000));
const LEAD_SECS = Number(process.env.LEAD_SECS ?? 75);
const WINDOW_SECS = Number(process.env.WINDOW_SECS ?? 90);
const GRACE_SECS = 600;
const TIP = 10_000n;
const BOUND = 0.05;

interface Venue {
  label: string;
  exchange: PhoenixExchangeKeys;
  market: PhoenixMarketKeys;
  traderAccount: string;
  subaccountIndex: number;
  side: "long" | "short";
  baseLots: bigint;
  markPrice: number;
}

interface Step {
  step: string;
  ok: boolean;
  detail: string;
  signature?: string;
  unitsConsumed?: number | null;
}
const steps: Step[] = [];

function die(msg: string): never {
  console.error(`\n✗ ${msg}`);
  finish(1);
}

function finish(code: number): never {
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ at: new Date().toISOString(), rpc: readTradeConfig().rpcUrl, steps }, null, 2));
  process.exit(code);
}

function record(s: Step) {
  steps.push(s);
  const mark = s.ok ? "✓" : "✗";
  const cu = s.unitsConsumed ? ` (${s.unitsConsumed} CU)` : "";
  console.log(`${mark} ${s.step}: ${s.detail}${cu}${s.signature ? `\n    ${explorer(s.signature)}` : ""}`);
}

function explorer(sig: string): string {
  const url = readTradeConfig().rpcUrl;
  if (url.includes("devnet")) return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
  if (url.includes("127.0.0.1") || url.includes("localhost")) return `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(url)}`;
  return `https://explorer.solana.com/tx/${sig}`;
}

async function keypair(path: string | undefined, name: string): Promise<KeyPairSigner> {
  if (!path) die(`Set ${name} to a keypair JSON file.`);
  return createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]));
}

async function loadVenue(owner: string, symbol: string): Promise<Venue> {
  const file = process.env.TIMEOUT_VENUE;
  if (file) {
    const v = JSON.parse(readFileSync(file, "utf8")) as {
      name: string;
      exchange: PhoenixExchangeKeys;
      market: PhoenixMarketKeys;
      owner: string;
      traderAccount: string;
      subaccountIndex: number;
      position: { side: "long" | "short"; baseLots: number; markPrice: number };
    };
    if (v.owner !== owner) die(`TEST_WALLET_KEYPAIR is ${owner} but the venue's trader is ${v.owner}.`);
    return {
      label: v.name,
      exchange: v.exchange,
      market: v.market,
      traderAccount: v.traderAccount,
      subaccountIndex: v.subaccountIndex,
      side: v.position.side,
      baseLots: BigInt(Math.abs(v.position.baseLots)),
      markPrice: v.position.markPrice,
    };
  }
  // Mainnet: Phoenix's exchange snapshot and the wallet's live position.
  const [{ exchangeSnapshot, phoenix }, { getAccount }] = await Promise.all([
    import("@/lib/trade/server/phoenix"),
    import("@/lib/phoenix/trader"),
  ]);
  const snap = await exchangeSnapshot(phoenix(readTradeConfig()));
  const m = snap.markets.find((x) => x.symbol.toUpperCase() === symbol || x.symbol.toUpperCase() === `${symbol}-PERP`);
  if (!m) die(`Phoenix has no ${symbol} market.`);
  const book = await getAccount(owner, { noResolve: true });
  const p = book.positions.find((x) => x.symbol.toUpperCase().startsWith(symbol));
  if (!p) die(`No open ${symbol} position on this wallet. Open a small one in the Phoenix app first.`);
  return {
    label: "mainnet",
    exchange: {
      globalConfig: snap.exchange.globalConfig,
      perpAssetMap: snap.exchange.perpAssetMap,
      globalTraderIndex: [...snap.exchange.globalTraderIndex],
      activeTraderBuffer: [...snap.exchange.activeTraderBuffer],
    },
    market: { symbol, assetId: m.assetId, orderbook: m.marketPubkey, spline: m.splinePubkey, tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals, takerFee: m.takerFee },
    traderAccount: await traderAccountAddress(owner, p.subaccountIndex),
    subaccountIndex: p.subaccountIndex,
    side: p.side,
    baseLots: sizeToLots(p.size, m.baseLotsDecimals),
    markPrice: p.markPrice,
  };
}

async function main() {
  const owner = await keypair(process.env.TEST_WALLET_KEYPAIR, "TEST_WALLET_KEYPAIR");
  const keeper = process.env.KEEPER_KEYPAIR ? await keypair(process.env.KEEPER_KEYPAIR, "KEEPER_KEYPAIR") : owner;
  const symbol = (process.env.SYMBOL ?? "SOL").toUpperCase();
  const fraction = Math.min(1, Math.max(0.01, Number(process.env.CUT_FRACTION ?? 0.5)));
  const config = readTradeConfig();
  const rpc = createRpc(config.rpcUrl);
  const fee = config.priorityFeeMicroLamports;
  const venue = await loadVenue(owner.address, symbol);
  const pathB = (process.env.PATH_B ?? (process.env.TIMEOUT_VENUE ? "1" : "0")) === "1";
  console.log(`${venue.label}: wallet ${owner.address}, keeper ${keeper.address}, ${send ? "SENDING" : "simulate only"}`);

  const program = await rpc.call<{ value: { executable: boolean } | null }>("getAccountInfo", [TIMEOUT_PROGRAM_ID, { encoding: "base64", commitment: "confirmed" }]);
  record({ step: "program deployed", ok: !!program.value?.executable, detail: TIMEOUT_PROGRAM_ID });
  if (!program.value?.executable && send) die("Deploy the Timeout program first (docs/TIMEOUT.md).");

  const blockhash = () => rpc.latestBlockhash();
  const tx = async (step: string, ixs: TxInstruction[], cu: number, signer = owner) => {
    const r = await simulateThenSend({ rpc, payer: signer, instructions: ixs, computeUnits: cu, priorityFeeMicroLamports: fee, blockhash: await blockhash(), dryRun: !send });
    const ok = r.state === "confirmed" || r.state === "simulated";
    record({
      step,
      ok,
      detail: r.state === "rejected" || r.state === "failed" || r.state === "expired" ? `${r.state}: ${r.reason}` : r.state,
      signature: "signature" in r && r.state === "confirmed" ? r.signature : undefined,
      unitsConsumed: "unitsConsumed" in r ? r.unitsConsumed : undefined,
    });
    if (r.state === "rejected") r.logs.slice(-6).forEach((l) => console.log(`    ${l}`));
    return r;
  };
  // On-chain position check: Timeout's guard, simulated with exact bounds.
  const probe = async (step: string, lots: bigint) => {
    const ix = buildGuardInstruction({
      traderAccount: venue.traderAccount,
      notBefore: 0n,
      notAfter: 1n << 62n,
      minAbsBaseLots: lots,
      maxAbsBaseLots: lots,
      assetId: venue.market.assetId,
      side: venue.side,
    });
    const { wire } = await signTransaction({ payer: owner, instructions: [ix], computeUnits: 20_000, priorityFeeMicroLamports: 0, lifetime: await blockhash() });
    const sim = await simulateWire(rpc, wire);
    record({ step, ok: sim.error === null, detail: sim.error ?? `position is ${venue.side} ${lots} lots` });
    return sim.error === null;
  };

  const lots = venue.baseLots;
  const cutLots = BigInt(Math.max(1, Math.floor(Number(lots) * fraction)));
  const isLong = venue.side === "long";
  const cutLimit = priceToTicks(venue.markPrice * (isLong ? 1 - BOUND : 1 + BOUND), venue.market, isLong ? "ceil" : "floor");
  const restoreLimit = priceToTicks(venue.markPrice * (isLong ? 1 + BOUND : 1 - BOUND), venue.market, isLong ? "floor" : "ceil");
  console.log(`position ${venue.side} ${lots} lots @ ~$${venue.markPrice}; cut ${cutLots} lots ${LEAD_SECS}s after arming, restore ${WINDOW_SECS}s later`);
  if (!(await probe("position matches before arming", lots))) die("The position on-chain is not what the venue says.");

  const windowStart = nowSecs() + BigInt(LEAD_SECS);
  const windowEnd = windowStart + BigInt(WINDOW_SECS);
  const { instructions, addresses } = await buildArmInstructions({
    owner: owner.address,
    traderAccount: venue.traderAccount,
    market: venue.market,
    playId: newPlayId(),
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
  console.log(`play ${addresses.play}\ndelegate ${addresses.delegate}\npermission ${addresses.permission}`);
  const arm = await tx("arm + grant Phoenix permission", instructions, COMPUTE_UNIT_LIMITS.arm);
  if (arm.state !== "confirmed") finish(arm.state === "simulated" ? 0 : 1);

  const keeperDeps = {
    rpc,
    keeper,
    exchange: venue.exchange,
    marketByOrderbook: () => ({ orderbook: venue.market.orderbook, spline: venue.market.spline }),
    dryRun: false,
    priorityFeeMicroLamports: fee,
  };
  // An early crank must be refused by the program (simulated, never sent).
  const early = await runKeeperRound({ ...keeperDeps, dryRun: true });
  const earlyOutcome = early.outcomes.find((o) => o.play === addresses.play);
  record({ step: "keeper before the window", ok: !earlyOutcome, detail: earlyOutcome ? `unexpected ${earlyOutcome.state}` : `no action; next wake ${early.nextWakeSecs}` });

  const deadline = Number(windowEnd) + GRACE_SECS;
  let finalStatus: number | null = null;
  for (;;) {
    const info = await rpc.call<{ value: { data: [string, string] } | null }>("getAccountInfo", [addresses.play, { encoding: "base64", commitment: "confirmed" }]);
    const play = info.value ? decodePlay(base64Decode(info.value.data[0])) : null;
    if (!play) break;
    finalStatus = play.status;
    if (play.status === PlayStatus.Restored || Date.now() / 1000 > deadline) {
      record({
        step: "play finished",
        ok: play.status === PlayStatus.Restored && play.removedBaseLots === cutLots && play.restoredBaseLots === cutLots,
        detail: `status ${play.status}, position at arm ${play.positionAtArm}, removed ${play.removedBaseLots}, restored ${play.restoredBaseLots}`,
      });
      if (play.status !== PlayStatus.Restored) await tx("cancel", [buildCancelInstruction(owner.address, addresses.play)], COMPUTE_UNIT_LIMITS.cancel);
      break;
    }
    const round = await runKeeperRound(keeperDeps);
    for (const o of round.outcomes.filter((x) => x.play === addresses.play)) {
      if (o.kind === "cut" && o.state === "confirmed") await probe("position after the cut", lots - cutLots);
      record({ step: `keeper ${o.kind}`, ok: o.state === "confirmed", detail: "reason" in o ? `${o.state}: ${o.reason}` : o.state, signature: "signature" in o ? o.signature : undefined });
    }
    await sleep(round.nextWakeSecs ? Math.max(1_000, Math.min(10_000, Number(round.nextWakeSecs) * 1000 - Date.now() + 1_500)) : 5_000);
  }
  if (finalStatus === PlayStatus.Restored) await probe("position after the restore (bounded: back to the start, not past it)", lots);

  // A second restore attempt is refused: the play is spent (simulated).
  const closeRound = await runKeeperRound(keeperDeps);
  const closed = closeRound.outcomes.find((o) => o.play === addresses.play);
  record({ step: "keeper closes the finished play (rent to owner)", ok: closed?.state === "confirmed", detail: closed ? closed.state : "not closed", signature: closed && "signature" in closed ? closed.signature : undefined });
  await tx("revoke Phoenix permission", [revokePermissionIx(owner.address, addresses.delegate, addresses.permission)], COMPUTE_UNIT_LIMITS.cancel);

  if (pathB) await runPathB(rpc, owner, venue, lots, fee, tx, probe);

  const failed = steps.filter((s) => !s.ok);
  console.log(`\n${failed.length === 0 ? "PASS" : "FAIL"}: ${steps.length - failed.length}/${steps.length} steps`);
  finish(failed.length === 0 ? 0 : 1);
}

/**
 * Path B, nothing delegated: a durable-nonce, pre-signed, guarded reduce
 * order. Rejected before its window, lands inside it, cannot be replayed.
 */
async function runPathB(
  rpc: RpcClient,
  owner: KeyPairSigner,
  venue: Venue,
  lots: bigint,
  fee: number,
  tx: (step: string, ixs: TxInstruction[], cu: number) => Promise<unknown>,
  probe: (step: string, lots: bigint) => Promise<boolean>,
) {
  const nonce = await generateKeyPairSigner();
  const rent = rentExemptLamports(80);
  const create = createNonceAccountIxs(owner.address, nonce.address, owner.address, rent);
  const r = await simulateThenSend({
    rpc,
    payer: owner,
    signers: [nonce],
    instructions: create,
    computeUnits: 10_000,
    priorityFeeMicroLamports: fee,
    blockhash: await rpc.latestBlockhash(),
    dryRun: false,
  });
  record({ step: "path B: create durable nonce", ok: r.state === "confirmed", detail: r.state, signature: "signature" in r ? r.signature : undefined });
  if (r.state !== "confirmed") return;
  const info = await rpc.call<{ value: { data: [string, string] } }>("getAccountInfo", [nonce.address, { encoding: "base64", commitment: "confirmed" }]);
  const { base58Encode } = await import("@/lib/timeout");
  const nonceValue = base58Encode(base64Decode(info.value.data[0]).subarray(40, 72));

  const reduce = BigInt(Math.max(1, Number(lots) / 10));
  const notBefore = nowSecs() + 20n;
  const isLong = venue.side === "long";
  const ixs = presignedReduceInstructions({
    trader: owner.address,
    traderAccount: venue.traderAccount,
    exchange: venue.exchange,
    market: venue.market,
    side: venue.side,
    positionBaseLots: lots,
    reduceBaseLots: reduce,
    limitTicks: priceToTicks(venue.markPrice * (isLong ? 1 - BOUND : 1 + BOUND), venue.market, isLong ? "ceil" : "floor"),
    notBefore,
    notAfter: notBefore + 300n,
    nonceAccount: nonce.address,
  }).slice(1); // kit prepends AdvanceNonceAccount for a durable-nonce lifetime
  const signed = await signTransaction({
    payer: owner,
    instructions: ixs,
    computeUnits: 120_000,
    priorityFeeMicroLamports: fee,
    lifetime: { nonce: nonceValue, nonceAccount: nonce.address, nonceAuthority: owner.address },
  });
  const early = await simulateWire(rpc, signed.wire);
  record({ step: "path B: pre-signed order refused before its window", ok: early.error?.startsWith("GuardClock") ?? false, detail: early.error ?? "unexpectedly passed" });

  while (nowSecs() <= notBefore) await sleep(2_000);
  const sim = await simulateWire(rpc, signed.wire);
  if (sim.error) {
    record({ step: "path B: pre-signed order inside its window", ok: false, detail: sim.error });
    return;
  }
  const height = await rpc.call<number>("getBlockHeight", [{ commitment: "confirmed" }]);
  const status = await sendAndConfirm(rpc, signed.wire, signed.signature, { lastValidBlockHeight: BigInt(height) + 1_000_000n, timeoutMs: 60_000 });
  record({ step: "path B: pre-signed order lands inside its window", ok: status.state === "confirmed", detail: status.state, signature: signed.signature, unitsConsumed: sim.unitsConsumed });
  if (status.state === "confirmed") await probe("path B: position reduced by the pre-signed amount", lots - reduce);
  const replay = await simulateWire(rpc, signed.wire);
  record({ step: "path B: replay refused (nonce advanced)", ok: replay.error !== null, detail: replay.error ?? "replay would land" });
  await tx("path B: withdraw the nonce rent", [withdrawNonceIx(nonce.address, owner.address, owner.address, rent)], 10_000);
}

main().catch((e: unknown) => die(e instanceof Error ? (e.stack ?? e.message) : String(e)));
