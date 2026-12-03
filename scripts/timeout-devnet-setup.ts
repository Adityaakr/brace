/**
 * Devnet venue setup for the Timeout rehearsal: list a SOL market on the stub
 * venue, give the test wallet a trader account and a 20 SOL long, and write
 * the venue manifest `pnpm timeout:smoke` reads. Idempotent.
 *
 * Env: SOLANA_RPC_URL (devnet), TEST_WALLET_KEYPAIR, VENUE_OUT (manifest path).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc } from "@/lib/trade/server/rpc";
import {
  explorerTx,
  priceToTicks,
  setTimeoutNetwork,
  STUB_VENUE,
  stubExchangeKeys,
  stubInitMarketIx,
  stubInitTraderIx,
  stubMarketAddresses,
  stubSetPositionIx,
  stubTraderAddress,
  TIMEOUT_PROGRAM_ID,
  type TxInstruction,
} from "@/lib/timeout";
import { simulateThenSend } from "@/lib/timeout/server/tx";

const ASSET_ID = 2;
const MARK_USD = 150;
const POSITION_LOTS = 2_000n; // 20 SOL at 2 base-lot decimals
const MARKET = { symbol: "SOL", assetId: ASSET_ID, tickSize: 10, baseLotsDecimals: 2, takerFee: 0.00035 };

async function main() {
  setTimeoutNetwork("devnet");
  const path = process.env.TEST_WALLET_KEYPAIR;
  const out = process.env.VENUE_OUT;
  if (!path || !out) throw new Error("Set TEST_WALLET_KEYPAIR and VENUE_OUT.");
  const owner = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]));
  const rpc = createRpc(readTradeConfig().rpcUrl);
  const exists = async (a: string) =>
    (await rpc.call<{ value: unknown }>("getAccountInfo", [a, { encoding: "base64", commitment: "confirmed" }])).value !== null;
  for (const [name, id] of [["stub venue", STUB_VENUE], ["Timeout", TIMEOUT_PROGRAM_ID]] as const) {
    if (!(await exists(id))) throw new Error(`${name} program ${id} is not deployed on this cluster.`);
  }

  const send = async (label: string, ixs: TxInstruction[]) => {
    const r = await simulateThenSend({
      rpc,
      payer: owner,
      instructions: ixs,
      computeUnits: 60_000,
      priorityFeeMicroLamports: 1_000,
      blockhash: await rpc.latestBlockhash(),
      dryRun: false,
    });
    if (r.state !== "confirmed") throw new Error(`${label}: ${"reason" in r ? r.reason : r.state}`);
    console.log(`✓ ${label}\n    ${explorerTx(r.signature)}`);
  };

  const { orderbook, spline } = await stubMarketAddresses(ASSET_ID);
  const markTicks = priceToTicks(MARK_USD, MARKET, "floor");
  if (!(await exists(orderbook))) await send(`list SOL-PERP on the stub venue at $${MARK_USD}`, [await stubInitMarketIx(owner.address, ASSET_ID, markTicks)]);
  const trader = await stubTraderAddress(owner.address, 0);
  if (!(await exists(trader))) await send("create the trader account", [await stubInitTraderIx(owner.address, 0, ASSET_ID)]);
  await send(`open a ${Number(POSITION_LOTS) / 100} SOL long`, [await stubSetPositionIx(owner.address, 0, POSITION_LOTS)]);

  writeFileSync(
    out,
    JSON.stringify(
      {
        name: "brace-timeout-devnet",
        network: "devnet",
        phoenixProgramId: STUB_VENUE,
        exchange: await stubExchangeKeys(),
        market: { ...MARKET, orderbook, spline },
        owner: owner.address,
        traderAccount: trader,
        subaccountIndex: 0,
        position: { side: "long", baseLots: Number(POSITION_LOTS), markPrice: MARK_USD },
      },
      null,
      2,
    ),
  );
  console.log(`venue manifest -> ${out}`);
}

main().catch((e: unknown) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
