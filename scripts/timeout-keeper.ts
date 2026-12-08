/**
 * Timeout keeper CLI.
 *
 *   pnpm timeout:keeper                 # one dry-run round (simulate only)
 *   pnpm timeout:keeper --send          # crank for real
 *   pnpm timeout:keeper --send --loop   # keep running, sleeping until the next leg
 *
 * Env:
 *   SOLANA_RPC_URL           mainnet RPC (default: public endpoint)
 *   KEEPER_KEYPAIR           path to a Solana CLI keypair JSON (pays fees, earns tips)
 *   TIMEOUT_ATTESTER_KEYPAIR optional: the attester key for odds/outcome plays
 *   TIMEOUT_ATTEST_POLICY    `sign-when-due` makes that key co-sign the due
 *                            attested legs of TIMEOUT_ATTEST_PLAYS without
 *                            checking odds or outcome. Rehearsals only.
 *                            Unset, attested legs wait.
 *   TIMEOUT_ATTEST_PLAYS     with sign-when-due, required: comma-separated
 *                            play addresses it may sign for
 *
 * The keeper can never move funds: the program bounds every order. Its key
 * only pays transaction fees, which the per-leg tip repays. The attester's
 * signature is the trigger itself, so holding that key is not a reason to
 * sign: no odds or outcome check ships here yet, and without the explicit
 * rehearsal policy this keeper co-signs nothing.
 */
import { readFileSync } from "node:fs";
import { createKeyPairSignerFromBytes, type KeyPairSigner } from "@solana/kit";
import { readTradeConfig } from "@/lib/trade/config";
import { exchangeSnapshot, phoenix } from "@/lib/trade/server/phoenix";
import { createRpc } from "@/lib/trade/server/rpc";
import { attestPolicyFromEnv, runKeeperRound, type KeeperDeps } from "@/lib/timeout/server/keeper";

const args = new Set(process.argv.slice(2));
const send = args.has("--send");
const loop = args.has("--loop");
const MIN_SLEEP_MS = 2_000;
const MAX_SLEEP_MS = 60_000;

async function signer(path: string | undefined, name: string): Promise<KeyPairSigner | null> {
  if (!path) return null;
  try {
    const bytes = Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]);
    return await createKeyPairSignerFromBytes(bytes);
  } catch (e) {
    throw new Error(`${name}: cannot read keypair at ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function deps(): Promise<KeeperDeps> {
  const config = readTradeConfig();
  const keeper = await signer(process.env.KEEPER_KEYPAIR, "KEEPER_KEYPAIR");
  if (!keeper) throw new Error("Set KEEPER_KEYPAIR to a keypair file (it pays fees; tips repay it).");
  const attester = await signer(process.env.TIMEOUT_ATTESTER_KEYPAIR, "TIMEOUT_ATTESTER_KEYPAIR");
  const approveAttested = attestPolicyFromEnv(process.env);
  if (attester && !approveAttested) console.log("attester key loaded, no attestation policy: odds and outcome legs will wait.");
  if (!attester && approveAttested) console.log("TIMEOUT_ATTEST_POLICY is set but TIMEOUT_ATTESTER_KEYPAIR is not: nothing to co-sign with, so odds and outcome legs will wait.");
  if (attester && approveAttested) console.log("TIMEOUT_ATTEST_POLICY=sign-when-due: co-signing the listed plays' due attested legs WITHOUT checking odds or outcome (rehearsals only).");
  const snap = await exchangeSnapshot(phoenix(config));
  const byOrderbook = new Map(snap.markets.map((m) => [m.marketPubkey, { orderbook: m.marketPubkey, spline: m.splinePubkey }]));
  return {
    rpc: createRpc(config.rpcUrl),
    keeper,
    attesters: attester ? [attester] : [],
    approveAttested: attester ? approveAttested : undefined,
    exchange: {
      globalConfig: snap.exchange.globalConfig,
      perpAssetMap: snap.exchange.perpAssetMap,
      globalTraderIndex: [...snap.exchange.globalTraderIndex],
      activeTraderBuffer: [...snap.exchange.activeTraderBuffer],
    },
    marketByOrderbook: (ob) => byOrderbook.get(ob) ?? null,
    dryRun: !send,
    priorityFeeMicroLamports: config.priorityFeeMicroLamports,
    log: (line) => console.log(`  ${line}`),
  };
}

async function main() {
  const d = await deps();
  console.log(`keeper ${d.keeper.address} ${send ? "SENDING" : "dry run"}${loop ? ", looping" : ""}`);
  for (;;) {
    const round = await runKeeperRound(d);
    console.log(
      `scanned ${round.scanned} plays, ${round.outcomes.length} actions, ${round.awaitingAttester.length} awaiting attester, ${round.rpcCalls} RPC calls, ${round.elapsedMs.toFixed(0)} ms`,
    );
    for (const o of round.outcomes) {
      const detail = "reason" in o ? o.reason : "signature" in o ? o.signature : `${o.unitsConsumed ?? "?"} CU`;
      console.log(`  ${o.kind.padEnd(7)} ${o.play} ${o.state}: ${detail}`);
    }
    if (!loop) return;
    const now = Date.now();
    const next = round.nextWakeSecs === null ? now + MAX_SLEEP_MS : Number(round.nextWakeSecs) * 1000;
    const wait = round.outcomes.some((o) => o.state === "skipped" || o.state === "expired")
      ? MIN_SLEEP_MS * 5
      : Math.min(MAX_SLEEP_MS, Math.max(MIN_SLEEP_MS, next - now));
    await new Promise((r) => setTimeout(r, wait));
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
