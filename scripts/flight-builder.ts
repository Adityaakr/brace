/**
 * Phoenix Flight builder setup for Brace: check an address, and build the one
 * transaction that registers it.
 *
 *   pnpm flight:builder status <ADDRESS>
 *       What Flight and Phoenix know about ADDRESS: its Phoenix trader account,
 *       its BuilderState (registered? active? fee?), Flight's fee cap, and
 *       what is left to do.
 *
 *   pnpm flight:builder register <ADDRESS> --fee-bps <0-10> [--keypair <path> --send]
 *       Builds Flight's RegisterBuilder instruction for ADDRESS and simulates
 *       it on mainnet. Without --send it prints the unsigned transaction
 *       (base64) for the owner's wallet to sign. With --keypair (a Solana CLI
 *       keypair file for ADDRESS, read locally and never printed) and --send
 *       it signs, sends and confirms it.
 *
 *   pnpm flight:builder fee <ADDRESS> --fee-bps <0-10> [--keypair <path> --send]
 *       The same, for Flight's UpdateFee on an existing builder.
 *
 * RPC: SOLANA_RPC_URL (default the public mainnet endpoint). Brace never holds
 * this key: the builder is Brace's own fee wallet, signed by its owner.
 */
import { readFileSync } from "node:fs";
import { flight, getPhoenixTraderSubaccountAddress } from "@ellipsis-labs/rise";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createKeyPairSignerFromBytes,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransaction,
  type Instruction,
} from "@solana/kit";
import { computeBudgetIxs } from "@/lib/trade/server/build";
import { judgeBuilder, PHOENIX_PROGRAM } from "@/lib/trade/server/flight";
import { createRpc } from "@/lib/trade/server/rpc";

const [cmd, who, ...rest] = process.argv.slice(2);
const opt = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const RPC_URL = process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";
const rpc = createRpc(RPC_URL);

function usage(msg?: string): never {
  if (msg) console.error(msg);
  console.error("usage: pnpm flight:builder status <ADDRESS> | register <ADDRESS> --fee-bps N [--keypair PATH --send] | fee <ADDRESS> --fee-bps N [--keypair PATH --send]");
  process.exit(2);
}

if (!cmd || !who || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(who)) usage();
const authority = who;

type AccountValue = { owner: string; data: [string, string]; lamports: number } | null;
const account = async (a: string) => (await rpc.call<{ value: AccountValue }>("getAccountInfo", [a, { encoding: "base64", commitment: "confirmed" }])).value;

async function status() {
  const [trader, builderAccount, globalAccount] = await Promise.all([
    getPhoenixTraderSubaccountAddress({ authority: authority as never, traderPdaIndex: 0, subaccountIndex: 0, phoenixProgramAddress: PHOENIX_PROGRAM as never }),
    flight.getFlightBuilderStateAddress(authority as never, PHOENIX_PROGRAM as never),
    flight.getFlightGlobalStateAddress(PHOENIX_PROGRAM as never),
  ]);
  const [traderAcc, builderAcc, globalAcc] = await Promise.all([account(trader), account(builderAccount), account(globalAccount)]);
  const cap = globalAcc ? flight.getGlobalStateDecoder().decode(new Uint8Array(Buffer.from(globalAcc.data[0], "base64"))).maxFeeCapBps : null;
  const judged = await judgeBuilder({ builderAuthority: authority, builderPdaIndex: 0, builderSubaccountIndex: 0 }, builderAccount, builderAcc);
  console.log(
    JSON.stringify(
      {
        authority,
        phoenixTraderAccount: { address: trader, exists: !!traderAcc },
        flightBuilderState: { address: builderAccount, exists: !!builderAcc, live: judged.live, feeBps: builderAcc ? judged.feeBps : null, reason: judged.reason },
        flightMaxFeeCapBps: cap === null ? null : Number(cap),
      },
      null,
      2,
    ),
  );
  if (!traderAcc) console.log("\nNext: activate a Phoenix trading account for this address (bracemarkets.com/portfolio → Activate, or phoenix.trade), then register.");
  else if (!builderAcc) console.log("\nNext: pnpm flight:builder register", authority, "--fee-bps <0-10>");
  else if (judged.live) console.log("\nLive. Set BRACE_BUILDER_AUTHORITY=" + authority + " on the deployment (and BRACE_BUILDER_FEE_BPS=" + judged.feeBps + " to match).");
}

async function buildAndMaybeSend(ix: Instruction) {
  const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash({ calls: 0 });
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(address(authority), m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as never, lastValidBlockHeight }, m),
    (m) => appendTransactionMessageInstructions([...computeBudgetIxs(100_000, 50_000), ix], m),
  );
  const compiled = compileTransaction(msg);
  const unsigned = getBase64EncodedWireTransaction(compiled);
  const sim = await rpc.call<{ value: { err: unknown; logs: string[] | null; unitsConsumed?: number } }>("simulateTransaction", [
    unsigned,
    { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" },
  ]);
  console.log(`Simulation: ${sim.value.err ? `FAILED ${JSON.stringify(sim.value.err)}` : "ok"} (${sim.value.unitsConsumed ?? "?"} CU)`);
  for (const l of (sim.value.logs ?? []).slice(-8)) console.log("  " + l);
  const keypair = opt("keypair");
  if (!rest.includes("--send") || !keypair) {
    console.log("\nUnsigned transaction (base64), for the owner's wallet to sign and send:\n" + unsigned);
    console.log("\nOr sign and send it here: add --keypair <path to this address's keypair file> --send");
    return;
  }
  if (sim.value.err) usage("Not sending: the simulation failed.");
  const signer = await createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(readFileSync(keypair, "utf8")) as number[]));
  if (signer.address !== authority) usage(`The keypair is for ${signer.address}, not ${authority}.`);
  const signed = await signTransaction([signer.keyPair], compiled);
  const sig = getBase58Decoder().decode(Object.values(signed.signatures)[0]!);
  await rpc.call("sendTransaction", [getBase64EncodedWireTransaction(signed), { encoding: "base64", skipPreflight: false }]);
  console.log("Sent", sig);
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2_000));
    const st = await rpc.call<{ value: ({ err: unknown; confirmationStatus: string | null } | null)[] }>("getSignatureStatuses", [[sig]]);
    const s = st.value[0];
    if (s?.err) usage(`Failed on chain: ${JSON.stringify(s.err)}`);
    if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") {
      console.log("Confirmed. Check with: pnpm flight:builder status", authority);
      return;
    }
  }
  console.log("Not confirmed within a minute; check with: pnpm flight:builder status", authority);
}

const feeBps = () => {
  const v = Number(opt("fee-bps"));
  if (!Number.isInteger(v) || v < 0 || v > 10) usage("--fee-bps must be a whole number from 0 to 10 (Flight caps builder fees at 10 bps).");
  return BigInt(v);
};

async function main() {
  if (cmd === "status") await status();
  else if (cmd === "register") await buildAndMaybeSend((await flight.buildRegisterBuilderIx({ traderAuthority: authority as never, feeBps: feeBps() })) as unknown as Instruction);
  else if (cmd === "fee") await buildAndMaybeSend((await flight.buildUpdateFeeIx({ traderAuthority: authority as never, feeBps: feeBps() })) as unknown as Instruction);
  else usage(`Unknown command ${cmd}.`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
