/**
 * Devnet end to end: every on-chain action Brace can take on a public
 * cluster, built and relayed the way the app does it, confirmed on chain and
 * checked against the accounts it changed. Failure paths included.
 *
 *   pnpm onchain:devnet                                  # the app's route handlers, in process
 *   APP_URL=http://localhost:3000 pnpm onchain:devnet    # a running Brace server's routes
 *
 * What runs, in order (see docs/ONCHAIN-PROOF.md for a recorded run):
 *   1. Preflight: the RPC's genesis hash must be devnet's, and both programs
 *      (Timeout tmoX…, stub venue Stbh…) must be deployed. Nothing is sent otherwise.
 *   2. Funding: throwaway keys under OUT_DIR/keys (0600). The trader is
 *      funded by the faucet, or by FUND_KEYPAIR when the faucet is closed;
 *      exit 3 prints the address and amount when neither works.
 *   3. Failure paths that need no funds: an unfunded wallet's arm, a
 *      transfer the relay must refuse, a transaction signed by the wrong key.
 *   4. A clock play through the app: POST /api/timeout/arm builds and
 *      simulates, the wallet signs the exact bytes, POST /api/trade/send
 *      relays and confirms, GET /api/timeout/plays shows the phase. Then the
 *      production keeper (runKeeperRound) cuts, restores and closes, and the
 *      owner revokes the venue permission through the relay.
 *   5. Owner backs out: arm a second play, a wrong signer's cancel is refused
 *      by the program, the owner's cancel + revoke lands.
 *   6. Expired blockhash: an arm built at the start is signed after its
 *      blockhash expired; the relay must report "expired" and nothing lands.
 *   7. Receipts: the quote-commitment memo (lib/receipts/commit.ts) lands and
 *      reads back with the same SHA-256.
 *
 * Phoenix and World have no devnet; their transaction-building path is
 * checked on mainnet by simulation only, in scripts/onchain-phoenix-sim.ts.
 *
 * Env: SOLANA_RPC_URL (default https://api.devnet.solana.com), OUT_DIR
 * (default .devnet/onchain, gitignored), APP_URL, FUND_KEYPAIR, LEAD_SECS
 * (default 25), WINDOW_SECS (default 30), HOLD_SECS (keep the second play armed
 * this long for a look in the UI; default 0).
 * Exit: 0 all checks passed, 1 a check failed, 2 refused to run, 3 needs devnet SOL.
 */
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const RPC_URL = (process.env.SOLANA_RPC_URL ||= "https://api.devnet.solana.com");
const OUT = resolve(process.env.OUT_DIR ?? ".devnet/onchain");
const APP_URL = process.env.APP_URL?.replace(/\/+$/, "") || null;
const LEAD_SECS = Number(process.env.LEAD_SECS ?? 25);
const WINDOW_SECS = Number(process.env.WINDOW_SECS ?? 30);
const GRACE_SECS = 600;
/** Keep the second play armed this long before cancelling it, for a look in the UI. */
const HOLD_SECS = Number(process.env.HOLD_SECS ?? 0);
const ASSET_ID = 2;
const MARK_USD = 150;
const POSITION_LOTS = 2_000n; // 20 SOL at 2 base-lot decimals
const CUT_LOTS = 1_500n;
const MARKET = { symbol: "SOL", assetId: ASSET_ID, tickSize: 10, baseLotsDecimals: 2, takerFee: 0.00035 };
const TRADER_MIN = 300_000_000n; // 0.3 SOL covers a full run with room to spare
const LAMPORTS = 1_000_000_000;

// The app reads these at module load: set them before anything is imported.
process.env.NEXT_PUBLIC_TIMEOUT_NETWORK = "devnet";
process.env.TIMEOUT_VENUE_FILE = join(OUT, "venue.json");

interface Step {
  id: string;
  action: string;
  via: string;
  signer: string;
  ok: boolean;
  detail: string;
  signature?: string;
}
const steps: Step[] = [];
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function record(s: Step): boolean {
  steps.push(s);
  console.log(`${s.ok ? "✓" : "✗"} [${s.id}] ${s.action}: ${s.detail}${s.signature ? `\n      ${explorer(s.signature)}` : ""}`);
  return s.ok;
}

function newSecret(): number[] {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return [...seed, ...pub];
}

async function main() {
  const kit = await import("@solana/kit");
  const { createRpc } = await import("@/lib/trade/server/rpc");
  const t = await import("@/lib/timeout");
  const { simulateThenSend, simulateWire, computeBudget, toKitInstruction } = await import("@/lib/timeout/server/tx");
  const { runKeeperRound, clusterTime } = await import("@/lib/timeout/server/keeper");
  t.setTimeoutNetwork("devnet");
  const rpc = createRpc(RPC_URL);

  // 1. Preflight -------------------------------------------------------------
  const genesis = await rpc.call<string>("getGenesisHash", []);
  if (genesis !== DEVNET_GENESIS) {
    console.error(`Refusing to run: ${RPC_URL} is not devnet (genesis ${genesis}).`);
    process.exit(2);
  }
  const programs = await rpc.call<{ value: ({ executable: boolean } | null)[] }>("getMultipleAccounts", [
    [t.TIMEOUT_PROGRAM_ID, t.STUB_VENUE],
    { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
  ]);
  const deployed = programs.value.map((v) => v?.executable === true);
  record({
    id: "P1",
    action: "Preflight: devnet, Timeout and stub venue deployed",
    via: "RPC",
    signer: "-",
    ok: deployed.every(Boolean),
    detail: `genesis ${short(genesis)}; Timeout ${deployed[0] ? "deployed" : "MISSING"}; stub venue ${deployed[1] ? "deployed" : "MISSING"}`,
  });
  if (!deployed.every(Boolean)) process.exit(2);

  // 2. Keys and funding ------------------------------------------------------
  mkdirSync(join(OUT, "keys"), { recursive: true, mode: 0o700 });
  const key = async (name: string) => {
    const p = join(OUT, "keys", `${name}.json`);
    if (!existsSync(p)) writeFileSync(p, JSON.stringify(newSecret()), { mode: 0o600 });
    chmodSync(p, 0o600);
    return kit.createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(p, "utf8")) as number[]));
  };
  const trader = await key("trader");
  const keeper = await key("keeper");
  const committer = await key("commit");
  const stranger = await key("unfunded"); // never funded: the insufficient-funds path
  const balance = async (a: string) => BigInt((await rpc.call<{ value: number }>("getBalance", [a, { commitment: "confirmed" }])).value);

  if ((await balance(trader.address)) < TRADER_MIN) {
    let funded = false;
    for (let i = 0; i < 4 && !funded; i++) {
      try {
        const sig = await rpc.call<string>("requestAirdrop", [trader.address, LAMPORTS], undefined, { retries: 0 });
        for (let j = 0; j < 20 && !funded; j++) {
          await sleep(1_500);
          funded = (await balance(trader.address)) >= TRADER_MIN;
        }
        if (funded) record({ id: "F0", action: "Faucet airdrop to the trader", via: "requestAirdrop", signer: "faucet", ok: true, detail: "1 SOL", signature: sig });
      } catch (e) {
        console.log(`  faucet: ${e instanceof Error ? e.message.slice(0, 140) : e}`);
        await sleep(2_000 * 2 ** i);
      }
    }
    if (!funded && process.env.FUND_KEYPAIR) {
      const funder = await kit.createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(process.env.FUND_KEYPAIR, "utf8")) as number[]));
      const r = await simulateThenSend({
        rpc,
        payer: funder,
        instructions: [transferIx(funder.address, trader.address, LAMPORTS)],
        computeUnits: 1_000,
        priorityFeeMicroLamports: 0,
        blockhash: await rpc.latestBlockhash(),
        dryRun: false,
      });
      funded = r.state === "confirmed";
      record({ id: "F0", action: "Fund the trader from FUND_KEYPAIR", via: "System transfer", signer: short(funder.address), ok: funded, detail: r.state, signature: "signature" in r ? r.signature : undefined });
    }
    if (!funded) {
      console.error(`\nNeeds devnet SOL: send 1 SOL to ${trader.address} on devnet (faucet: https://faucet.solana.com), then run again.`);
      writeProof("needs-funds");
      process.exit(3);
    }
  }
  console.log(`trader ${trader.address} (${Number(await balance(trader.address)) / LAMPORTS} SOL), keeper ${keeper.address}, commit ${committer.address}`);

  /** Harness plumbing (fixtures, funding): signed and sent by the script itself. */
  const plumbing = async (id: string, action: string, payer: typeof trader, ixs: import("@/lib/timeout").TxInstruction[], cu = 60_000) => {
    const r = await simulateThenSend({ rpc, payer, instructions: ixs, computeUnits: cu, priorityFeeMicroLamports: 1_000, blockhash: await rpc.latestBlockhash(), dryRun: false });
    return record({ id, action, via: "script (fixture)", signer: short(payer.address), ok: r.state === "confirmed", detail: r.state === "confirmed" ? "confirmed" : `${r.state}: ${"reason" in r ? r.reason : ""}`, signature: "signature" in r ? r.signature : undefined });
  };
  for (const [s, lamports] of [[keeper, 60_000_000], [committer, 20_000_000]] as const) {
    if ((await balance(s.address)) < BigInt(lamports) / 2n) await plumbing("F1", `Fund the ${s === keeper ? "keeper" : "commit key"} from the trader`, trader, [transferIx(trader.address, s.address, lamports)], 1_000);
  }

  // The app, in process or over HTTP ------------------------------------------
  const app = await appClient();

  // Venue fixture: market, trader account, a 20 SOL long at $150 ---------------
  const { orderbook, spline } = await t.stubMarketAddresses(ASSET_ID);
  const traderAccount = await t.stubTraderAddress(trader.address, 0);
  const exists = async (a: string) => (await rpc.call<{ value: unknown }>("getAccountInfo", [a, { encoding: "base64", commitment: "confirmed" }])).value !== null;
  const markTicks = t.priceToTicks(MARK_USD, MARKET, "floor");
  const fixture: import("@/lib/timeout").TxInstruction[] = [];
  if (!(await exists(orderbook))) fixture.push(await t.stubInitMarketIx(trader.address, ASSET_ID, markTicks));
  else fixture.push(await t.stubSetMarkIx(trader.address, ASSET_ID, markTicks));
  if (!(await exists(traderAccount))) fixture.push(await t.stubInitTraderIx(trader.address, 0, ASSET_ID));
  fixture.push(await t.stubSetPositionIx(trader.address, 0, POSITION_LOTS));
  await plumbing("V1", "Stub venue: SOL market at $150, trader account, 20 SOL long", trader, fixture);
  const exchange = await t.stubExchangeKeys();
  writeFileSync(
    join(OUT, "venue.json"),
    JSON.stringify({ name: "brace-onchain-devnet", network: "devnet", phoenixProgramId: t.STUB_VENUE, exchange, market: { ...MARKET, orderbook, spline }, owner: trader.address, traderAccount, subaccountIndex: 0, position: { side: "long", baseLots: Number(POSITION_LOTS), markPrice: MARK_USD } }, null, 2),
  );

  const readPosition = async () => {
    const v = await rpc.call<{ value: { data: [string, string] } | null }>("getAccountInfo", [traderAccount, { encoding: "base64", commitment: "confirmed" }]);
    return v.value ? new DataView(t.base64Decode(v.value.data[0]).buffer).getBigInt64(48, true) : null;
  };
  const readPlay = async (play: string) => {
    const v = await rpc.call<{ value: { data: [string, string] } | null }>("getAccountInfo", [play, { encoding: "base64", commitment: "confirmed" }]);
    return v.value ? t.decodePlay(t.base64Decode(v.value.data[0])) : null;
  };
  const readPermission = async (permission: string) => {
    const v = await rpc.call<{ value: { data: [string, string] } | null }>("getAccountInfo", [permission, { encoding: "base64", commitment: "confirmed" }]);
    if (!v.value) return null;
    const d = new DataView(t.base64Decode(v.value.data[0]).buffer);
    return { bits: d.getBigUint64(80, true), expires: d.getBigInt64(88, true), actions: d.getBigInt64(96, true) };
  };
  const phaseOf = async (play: string) => {
    const r = await app.plays(trader.address);
    const row = (r.json.plays as { address: string; phase: { phase: string } }[] | undefined)?.find((p) => p.address === play);
    return { status: r.status, network: r.json.network as string, phase: row?.phase.phase ?? "absent" };
  };

  /** What the browser does: sign the exact bytes in the wallet, then relay. */
  const walletSign = async (b64: string, signer: typeof trader) => {
    const tx = kit.getTransactionDecoder().decode(kit.getBase64Encoder().encode(b64));
    return kit.getBase64EncodedWireTransaction(await kit.signTransaction([signer.keyPair], tx));
  };
  /** An owner transaction the app would build (compute budget + instructions, wallet as fee payer), simulated unsigned. */
  const ownerTx = async (owner: string, ixs: import("@/lib/timeout").TxInstruction[], cu: number) => {
    const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash();
    const msg = kit.pipe(
      kit.createTransactionMessage({ version: 0 }),
      (m) => kit.setTransactionMessageFeePayerSigner(kit.createNoopSigner(kit.address(owner)), m),
      (m) => kit.setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as never, lastValidBlockHeight }, m),
      (m) => kit.appendTransactionMessageInstructions([...computeBudget(cu, 20_000), ...ixs.map((ix) => toKitInstruction(ix))], m),
    );
    const transaction = kit.getBase64EncodedWireTransaction(kit.compileTransaction(msg));
    const sim = await rpc.call<{ value: { err: unknown } }>("simulateTransaction", [transaction, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" }]);
    return { transaction, lastValidBlockHeight: lastValidBlockHeight.toString(), simOk: sim.value.err === null, simErr: sim.value.err };
  };
  // `build` is the arm route's build token; the relay requires one where the app has BRACE_ATTEST_SECRET.
  // A9 and C4 relay owner transactions this script builds itself (no Brace builder yet), so they need an app without it.
  const relay = (transaction: string, lastValidBlockHeight: string, build?: string) => app.send({ transaction, lastValidBlockHeight, ...(build ? { build } : {}) });

  const now = await clusterTime(rpc);
  const armBody = (windowStart: bigint, owner = trader.address) => ({
    owner,
    symbol: "SOL",
    subaccountIndex: 0,
    cutBaseLots: CUT_LOTS.toString(),
    restoreBaseLots: CUT_LOTS.toString(),
    cutLimitTicks: t.priceToTicks(MARK_USD * 0.95, MARKET, "ceil").toString(),
    restoreLimitTicks: t.priceToTicks(MARK_USD * 1.05, MARKET, "floor").toString(),
    windowStart: Number(windowStart),
    windowEnd: Number(windowStart) + WINDOW_SECS,
    leadSecs: 0,
    restoreGraceSecs: GRACE_SECS,
    tipPerLegLamports: "20000",
  });

  // 3. Failure paths that need no funds ---------------------------------------
  {
    const r = await app.arm(armBody(now + 600n, stranger.address));
    const err = String(r.json.simulation?.error ?? r.json.error ?? "");
    record({
      id: "X1",
      action: "Insufficient funds: arm from a wallet with 0 SOL",
      via: "POST /api/timeout/arm",
      signer: short(stranger.address),
      ok: r.status === 200 && r.json.simulation?.ok === false && /SOL/.test(err) && !/^[{"[]/.test(err),
      detail: `HTTP ${r.status}, simulation.ok=${r.json.simulation?.ok}, user sees: "${err}"`,
    });
  }
  {
    const { transaction, lastValidBlockHeight } = await ownerTx(trader.address, [transferIx(trader.address, keeper.address, 1_000)], 1_000);
    const r = await relay(await walletSign(transaction, trader), lastValidBlockHeight);
    record({
      id: "X2",
      action: "Relay refuses a program Brace did not build for (System transfer)",
      via: "POST /api/trade/send",
      signer: short(trader.address),
      ok: r.status === 403 && r.json.code === "program_not_allowed",
      detail: `HTTP ${r.status} ${r.json.code ?? ""}: "${r.json.error ?? r.json.state}"`,
    });
  }

  // 4. Clock play: arm → keeper cut → restore → close → revoke --------------------
  // The expired-blockhash arm (step 6) is built now and signed at the end.
  const stale = await app.arm(armBody(now + 900n));
  const start = (await clusterTime(rpc)) + BigInt(LEAD_SECS);
  const armed = await app.arm(armBody(start));
  const playA = armed.json.addresses?.play as string;
  const permA = armed.json.addresses?.permission as string;
  const delegateA = armed.json.addresses?.delegate as string;
  record({
    id: "A1",
    action: "Arm: build + simulate the owner's one transaction",
    via: "POST /api/timeout/arm",
    signer: "-",
    ok: armed.status === 200 && armed.json.simulation?.ok === true && armed.json.network === "devnet",
    detail: `HTTP ${armed.status}, network ${armed.json.network}, simulation ${armed.json.simulation?.ok ? `ok (${armed.json.simulation.unitsConsumed} CU)` : `failed: ${armed.json.simulation?.error ?? armed.json.error}`}`,
  });
  if (armed.status !== 200 || !armed.json.simulation?.ok) return finish();
  const sent = await relay(await walletSign(armed.json.transaction, trader), armed.json.lastValidBlockHeight, armed.json.buildToken);
  record({ id: "A2", action: "Arm: wallet signs the exact bytes, Brace relays", via: "POST /api/trade/send", signer: short(trader.address), ok: sent.json.state === "confirmed", detail: sent.json.state === "confirmed" ? `confirmed, slot ${sent.json.slot}` : `HTTP ${sent.status} ${sent.json.state ?? ""} ${sent.json.code ?? ""}: ${sent.json.error ?? ""}`, signature: sent.json.signature });
  if (sent.json.state !== "confirmed") return finish();
  {
    const play = await readPlay(playA);
    const perm = await readPermission(permA);
    const ph = await phaseOf(playA);
    record({
      id: "A3",
      action: "Arm: state on chain and in the app",
      via: "getAccountInfo + GET /api/timeout/plays",
      signer: "-",
      ok: play?.status === t.PlayStatus.Armed && play.owner === trader.address && play.cutBaseLots === CUT_LOTS && play.positionAtArm === POSITION_LOTS && !!perm && (perm.bits & t.POSITION_AUTHORITY_PERMISSION) !== 0n && perm.actions === 2n && ph.phase === "waiting-cut",
      detail: `play status ${play?.status} (Armed), position at arm ${play?.positionAtArm} lots, cut ${play?.cutBaseLots}; permission bits 0x${perm?.bits.toString(16)}, actions ${perm?.actions}; /api/timeout/plays on ${ph.network}: ${ph.phase}`,
    });
  }

  const keeperDeps = {
    rpc,
    keeper,
    exchange,
    marketByOrderbook: (ob: string) => (ob === orderbook ? { orderbook, spline } : null),
    dryRun: false,
    priorityFeeMicroLamports: 1_000,
  };
  const mine = (r: Awaited<ReturnType<typeof runKeeperRound>>) => r.outcomes.find((o) => o.play === playA);
  {
    // Pretend the window is open: the planner sends it to simulation, the program refuses.
    const early = await runKeeperRound({ ...keeperDeps, dryRun: true, nowSecs: () => start });
    const o = mine(early);
    const reason = o && "reason" in o ? o.reason : "";
    record({ id: "A4", action: "Program error: a cut before the window", via: "keeper (simulated)", signer: short(keeper.address), ok: o?.state === "skipped" && /^TooEarly:/.test(reason), detail: `refused: "${reason || o?.state}"` });
  }

  const crank = async (leg: "cut" | "restore", expect: (s: string) => boolean, id: string, action: string) => {
    for (let i = 0; i < 40; i++) {
      const r = await runKeeperRound(keeperDeps);
      const o = mine(r);
      if (o && (o.state === "confirmed" || o.state === "failed" || o.state === "expired") && o.kind === leg) {
        const ok = o.state === "confirmed";
        return { ok, sig: "signature" in o ? o.signature : undefined, detail: ok ? "confirmed" : `${o.state}: ${"reason" in o ? o.reason : ""}` };
      }
      if (o?.state === "skipped" && !expect(o.reason)) return { ok: false, sig: undefined, detail: `skipped: ${o.reason}` };
      await sleep(3_000);
    }
    return { ok: false, sig: undefined, detail: `${action}: no ${leg} within two minutes` };
  };
  const tooEarly = (s: string) => /^TooEarly:/.test(s);

  const cut = await crank("cut", tooEarly, "A5", "cut");
  {
    const pos = await readPosition();
    const play = await readPlay(playA);
    const ph = await phaseOf(playA);
    record({ id: "A5", action: "Keeper cut inside the window (CPI delegated reduce order)", via: "keeper (runKeeperRound)", signer: short(keeper.address), ok: cut.ok && pos === POSITION_LOTS - CUT_LOTS && play?.status === t.PlayStatus.Cut && play.removedBaseLots === CUT_LOTS, detail: `${cut.detail}; position ${pos} lots (was ${POSITION_LOTS}); play status ${play?.status} (Cut), removed ${play?.removedBaseLots}; app phase ${ph.phase}`, signature: cut.sig });
  }
  if (!cut.ok) return finish();
  {
    const ix = await t.buildCrankInstruction("cut", { keeper: keeper.address, owner: trader.address, playId: BigInt(armed.json.playId), traderAccount, market: { orderbook, spline }, exchange });
    // A different fee than the keeper's, so these bytes are not the cut that already landed.
    const r = await simulateThenSend({ rpc, payer: keeper, instructions: [ix], computeUnits: t.COMPUTE_UNIT_LIMITS.cut, priorityFeeMicroLamports: 1_234, blockhash: await rpc.latestBlockhash(), dryRun: true });
    const reason = r.state === "rejected" ? r.reason : r.state;
    record({ id: "A6", action: "Program error: a second cut", via: "keeper (simulated)", signer: short(keeper.address), ok: r.state === "rejected" && /^WrongStatus:/.test(reason), detail: `refused: "${reason}"` });
  }

  const restore = await crank("restore", tooEarly, "A7", "restore");
  {
    const pos = await readPosition();
    const play = await readPlay(playA);
    record({ id: "A7", action: "Keeper restore after the window (bounded by the cut)", via: "keeper (runKeeperRound)", signer: short(keeper.address), ok: restore.ok && pos === POSITION_LOTS && play?.status === t.PlayStatus.Restored && play.restoredBaseLots === CUT_LOTS, detail: `${restore.detail}; position back to ${pos} lots; play status ${play?.status} (Restored), restored ${play?.restoredBaseLots}`, signature: restore.sig });
  }

  {
    const before = await balance(trader.address);
    let closed: { ok: boolean; sig?: string; detail: string } = { ok: false, detail: "not closed" };
    for (let i = 0; i < 5 && !closed.ok; i++) {
      const o = mine(await runKeeperRound(keeperDeps));
      if (o?.kind === "close") closed = { ok: o.state === "confirmed", sig: "signature" in o ? o.signature : undefined, detail: o.state };
      else await sleep(2_000);
    }
    const after = await balance(trader.address);
    const gone = !(await exists(playA));
    record({ id: "A8", action: "Keeper closes the finished play, rent to the owner", via: "keeper (runKeeperRound)", signer: short(keeper.address), ok: closed.ok && gone && after > before, detail: `${closed.detail}; play account ${gone ? "closed" : "still open"}; owner +${Number(after - before) / LAMPORTS} SOL`, signature: closed.sig });
  }
  {
    const tx = await ownerTx(trader.address, [t.revokePermissionIx(trader.address, delegateA, permA)], t.COMPUTE_UNIT_LIMITS.cancel);
    const r = await relay(await walletSign(tx.transaction, trader), tx.lastValidBlockHeight);
    const perm = await readPermission(permA);
    record({ id: "A9", action: "Owner revokes the venue permission", via: "POST /api/trade/send", signer: short(trader.address), ok: tx.simOk && r.json.state === "confirmed" && perm?.bits === 0n, detail: `${r.json.state ?? `HTTP ${r.status} ${r.json.code ?? ""}`}${r.json.error ? `: ${r.json.error}` : ""}; permission bits now 0x${perm?.bits.toString(16)}`, signature: r.json.signature });
  }

  // 5. Owner backs out; a wrong signer cannot --------------------------------------
  {
    const b = await app.arm(armBody((await clusterTime(rpc)) + 3_600n));
    const s = b.status === 200 && b.json.simulation?.ok ? await relay(await walletSign(b.json.transaction, trader), b.json.lastValidBlockHeight, b.json.buildToken) : { status: b.status, json: { state: "not built", error: b.json.error } };
    const playB = b.json.addresses?.play as string;
    record({ id: "C1", action: "Arm a second play (an hour out)", via: "POST /api/timeout/arm + /api/trade/send", signer: short(trader.address), ok: s.json.state === "confirmed", detail: s.json.state === "confirmed" ? "confirmed" : `${s.json.state}: ${s.json.error ?? ""}`, signature: s.json.signature });
    if (s.json.state === "confirmed" && HOLD_SECS > 0) {
      console.log(`  holding play ${playB} armed for ${HOLD_SECS}s: open the app as ${trader.address} to see it`);
      await sleep(HOLD_SECS * 1000);
    }
    if (s.json.state === "confirmed") {
      // Wrong signer: another wallet signs a cancel for this play.
      const forgedCancel = await ownerTx(keeper.address, [t.buildCancelInstruction(keeper.address, playB)], t.COMPUTE_UNIT_LIMITS.cancel);
      const sim = await simulateWire(rpc, await walletSign(forgedCancel.transaction, keeper));
      record({ id: "C2", action: "Wrong signer: another wallet tries to cancel the play", via: "simulate (signed)", signer: short(keeper.address), ok: /^WrongAuthority:/.test(sim.error ?? ""), detail: `refused: "${sim.error}"` });

      // Wrong signer at the relay: the owner's transaction carrying another key's signature.
      const ownCancel = await ownerTx(trader.address, [t.buildCancelInstruction(trader.address, playB)], t.COMPUTE_UNIT_LIMITS.cancel);
      const tx = kit.getTransactionDecoder().decode(kit.getBase64Encoder().encode(ownCancel.transaction));
      const forged = { ...tx, signatures: { ...tx.signatures, [trader.address]: await kit.signBytes(keeper.keyPair.privateKey, tx.messageBytes as unknown as Uint8Array) } };
      const r = await relay(kit.getBase64EncodedWireTransaction(forged as typeof tx), ownCancel.lastValidBlockHeight);
      const stillThere = await exists(playB);
      record({ id: "C3", action: "Wrong signer at the relay: bytes signed by a key that is not the fee payer", via: "POST /api/trade/send", signer: short(keeper.address), ok: r.status === 400 && r.json.code === "bad_signature" && /different wallet/.test(r.json.error ?? "") && stillThere, detail: `HTTP ${r.status} ${r.json.code ?? r.json.state}: "${r.json.error}"; nothing sent, play ${stillThere ? "untouched" : "GONE"}` });

      const back = await ownerTx(trader.address, [t.buildCancelInstruction(trader.address, playB), t.revokePermissionIx(trader.address, b.json.addresses.delegate, b.json.addresses.permission)], t.COMPUTE_UNIT_LIMITS.cancel + 5_000);
      const before = await balance(trader.address);
      const c = await relay(await walletSign(back.transaction, trader), back.lastValidBlockHeight);
      const gone = !(await exists(playB));
      const perm = await readPermission(b.json.addresses.permission);
      const after = await balance(trader.address);
      record({ id: "C4", action: "Owner cancels the play and revokes, one signature", via: "POST /api/trade/send", signer: short(trader.address), ok: back.simOk && c.json.state === "confirmed" && gone && perm?.bits === 0n, detail: `${c.json.state}${c.json.error ? `: ${c.json.error}` : ""}; play ${gone ? "closed" : "still open"}, permission bits 0x${perm?.bits.toString(16)}, owner ${after >= before ? "+" : ""}${Number(after - before) / LAMPORTS} SOL (rent back, fee paid)`, signature: c.json.signature });
    }
  }

  // 6. Expired blockhash ------------------------------------------------------------
  if (stale.status === 200 && stale.json.simulation?.ok) {
    const last = BigInt(stale.json.lastValidBlockHeight);
    for (let i = 0; i < 60 && BigInt(await rpc.call<number>("getBlockHeight", [{ commitment: "confirmed" }])) <= last; i++) await sleep(3_000);
    const r = await relay(await walletSign(stale.json.transaction, trader), stale.json.lastValidBlockHeight, stale.json.buildToken);
    const landed = await exists(stale.json.addresses.play);
    record({ id: "X3", action: "Expired blockhash: signed after the blockhash expired", via: "POST /api/trade/send", signer: short(trader.address), ok: r.json.state === "expired" && !landed, detail: `relay says ${r.json.state}; play ${landed ? "LANDED" : "never created"}` });
  } else {
    record({ id: "X3", action: "Expired blockhash", via: "POST /api/timeout/arm", signer: "-", ok: false, detail: `could not build: ${stale.json.error ?? stale.json.simulation?.error}` });
  }

  // 7. Receipts: the quote-commitment memo -------------------------------------------
  {
    const { ensureCommitted, canonicalJson, committedQuotes, sha256Hex } = await import("@/lib/receipts/commit");
    const { memoryStore } = await import("@/lib/receipts/store");
    const { readOnChain } = await import("@/lib/receipts/verify");
    const releaseAt = Date.now() + 3_600_000;
    const eventId = `devnet-harness-${Math.floor(Date.now() / 1000)}`;
    const snap = {
      v: 1,
      eventId,
      event: { id: eventId, kind: "fomc", title: "Devnet harness release", short: "Harness", releaseAt, sourceZone: "UTC", source: { name: "Brace devnet harness", url: "https://brace-beta.vercel.app" }, moves: ["crypto"] },
      takenAt: Date.now(),
      leadMinutes: 60,
      window: { start: releaseAt - 1_800_000, end: releaseAt + 3_600_000 },
      inputs: {},
      lines: [],
      market: null,
    } as unknown as import("@/lib/receipts/model").EventSnapshot;
    const res = await ensureCommitted(snap, memoryStore(), { rpc, signer: async () => committer, cluster: "devnet", priorityMicroLamports: 1_000, now: Date.now }, Date.now());
    const k = res.commitment;
    const back = k?.signature ? await readOnChain(rpc, k.signature) : null;
    const sha = await sha256Hex(canonicalJson(committedQuotes(snap)));
    record({ id: "R1", action: "Receipts: frozen-quote memo committed before a release", via: "lib/receipts/commit.ts (receipts loop)", signer: short(committer.address), ok: k?.state === "confirmed" && back?.sha256 === sha && back.eventId === eventId, detail: `${k?.state}; memo read back ${back?.sha256 === sha ? "matches" : "DOES NOT match"} sha256 ${sha.slice(0, 12)}…`, signature: k?.signature ?? undefined });
  }

  finish();

  function transferIx(from: string, to: string, lamports: number): import("@/lib/timeout").TxInstruction {
    const data = new Uint8Array(12);
    const dv = new DataView(data.buffer);
    dv.setUint32(0, 2, true);
    dv.setBigUint64(4, BigInt(lamports), true);
    return { programAddress: t.SYSTEM_PROGRAM_ID, accounts: [{ address: from, role: 3 }, { address: to, role: 1 }], data };
  }
}

interface AppResponse {
  status: number;
  // Route JSON, read loosely: the checks above say what they expect.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  json: any;
}

/** The three routes the app uses, called in process or over HTTP. */
async function appClient() {
  const headers = { "content-type": "application/json", "x-real-ip": "onchain-devnet" };
  const read = async (res: Response): Promise<AppResponse> => ({ status: res.status, json: await res.json().catch(() => ({})) });
  if (APP_URL) {
    console.log(`app: ${APP_URL} (its server must run with SOLANA_RPC_URL=devnet, NEXT_PUBLIC_TIMEOUT_NETWORK=devnet, TIMEOUT_VENUE_FILE=${join(OUT, "venue.json")})`);
    return {
      arm: async (body: unknown) => read(await fetch(`${APP_URL}/api/timeout/arm`, { method: "POST", headers, body: JSON.stringify(body) })),
      send: async (body: unknown) => read(await fetch(`${APP_URL}/api/trade/send`, { method: "POST", headers, body: JSON.stringify(body) })),
      plays: async (owner: string) => read(await fetch(`${APP_URL}/api/timeout/plays?owner=${owner}`, { cache: "no-store" })),
    };
  }
  console.log("app: route handlers in process (app/api/timeout/arm, app/api/trade/send, app/api/timeout/plays)");
  const [arm, send, plays] = await Promise.all([
    import("@/app/api/timeout/arm/route"),
    import("@/app/api/trade/send/route"),
    import("@/app/api/timeout/plays/route"),
  ]);
  const post = (url: string, body: unknown) => new Request(`http://brace.local${url}`, { method: "POST", headers, body: JSON.stringify(body) });
  return {
    arm: async (body: unknown) => read(await arm.POST(post("/api/timeout/arm", body))),
    send: async (body: unknown) => read(await send.POST(post("/api/trade/send", body))),
    plays: async (owner: string) => read(await plays.GET(new Request(`http://brace.local/api/timeout/plays?owner=${owner}`, { headers }))),
  };
}

function writeProof(outcome: string) {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `proof-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ outcome, network: "devnet", rpc: RPC_URL.replace(/api[-_]?key=[^&]+/i, "api-key=…"), via: APP_URL ?? "in-process route handlers", at: new Date().toISOString(), steps: steps.map((s) => ({ ...s, explorer: s.signature ? explorer(s.signature) : null })) }, null, 2));
  console.log(`proof: ${file}`);
}

function finish(): never {
  const failed = steps.filter((s) => !s.ok);
  console.log(`\n| # | Action | Via | Signer | Result | Transaction |\n|---|---|---|---|---|---|`);
  for (const s of steps) console.log(`| ${s.id} | ${s.action} | ${s.via} | ${s.signer} | ${s.ok ? "**pass**" : "**FAIL**"}: ${s.detail.replace(/\|/g, "/")} | ${s.signature ? `[\`${short(s.signature)}\`](${explorer(s.signature)})` : "-"} |`);
  console.log(`\n${failed.length === 0 ? "PASS" : "FAIL"}: ${steps.length - failed.length}/${steps.length} checks`);
  writeProof(failed.length === 0 ? "pass" : "fail");
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  writeProof("error");
  process.exit(1);
});
