/**
 * The security review's proofs of concept (docs/SECURITY.md), re-run against
 * the Timeout program deployed on public devnet. Run it after every devnet
 * upgrade: it proves the deployed binary carries the fixes, not only the
 * source. Devnet only; it refuses any other cluster.
 *
 *   OUT_DIR=/private/tmp/brace-onchain-devnet pnpm exec tsx scripts/timeout-audit-devnet.ts
 *
 * Reuses the throwaway keys of `pnpm onchain:devnet` (OUT_DIR/keys: trader,
 * keeper) and adds an `attester` key that never holds SOL. Run that harness
 * once first: it funds the keys and lists the stub venue's SOL market.
 *
 *   B7-02  Dust in a play's address cannot block arming: a stranger pre-funds
 *          the play PDA (below and above the play's rent), then the owner arms.
 *   B7-03  A crank with a substituted delegate is refused by Timeout itself
 *          (AccountMismatch, 6012) before the venue is called; the same crank
 *          with the play's own delegate simulates clean.
 *   B7-01  The production keeper holds the attester key but co-signs an
 *          attested leg only when a policy approves that leg: with no policy,
 *          a declining one or a throwing one, nothing is signed or sent.
 *   B7-12  A keeper dry run never asks a key to sign and lands nothing.
 *   Then an approved attested cut lands, co-signed by the attester.
 *
 * Every play it arms is cancelled and its permission revoked; the trader's
 * stub position is reset to 20 SOL. Exit 0 when every check passes.
 */
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const RPC_URL = (process.env.SOLANA_RPC_URL ||= "https://api.devnet.solana.com");
const OUT = resolve(process.env.OUT_DIR ?? ".devnet/onchain");
const ASSET_ID = 2;
const MARK_USD = 150;
const POSITION_LOTS = 2_000n;
const CUT_LOTS = 1_500n;
const TIP = 20_000n;
const MARKET = { symbol: "SOL", assetId: ASSET_ID, tickSize: 10, baseLotsDecimals: 2, takerFee: 0.00035 };
process.env.NEXT_PUBLIC_TIMEOUT_NETWORK = "devnet";

interface Check {
  id: string;
  finding: string;
  check: string;
  ok: boolean;
  detail: string;
  signature?: string;
}
const checks: Check[] = [];
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function record(c: Check): boolean {
  checks.push(c);
  console.log(`${c.ok ? "✓" : "✗"} [${c.id}] ${c.finding}: ${c.check}: ${c.detail}${c.signature ? `\n      ${explorer(c.signature)}` : ""}`);
  return c.ok;
}

async function main() {
  const kit = await import("@solana/kit");
  const { createRpc } = await import("@/lib/trade/server/rpc");
  const t = await import("@/lib/timeout");
  const { simulateThenSend } = await import("@/lib/timeout/server/tx");
  const { runKeeperRound, clusterTime } = await import("@/lib/timeout/server/keeper");
  t.setTimeoutNetwork("devnet");
  const rpc = createRpc(RPC_URL);

  const genesis = await rpc.call<string>("getGenesisHash", []);
  if (genesis !== DEVNET_GENESIS) {
    console.error(`Refusing to run: ${RPC_URL} is not devnet (genesis ${genesis}).`);
    process.exit(2);
  }
  const keyPath = (name: string) => join(OUT, "keys", `${name}.json`);
  for (const k of ["trader", "keeper"]) {
    if (!existsSync(keyPath(k))) {
      console.error(`Missing ${keyPath(k)}: run pnpm onchain:devnet with the same OUT_DIR first.`);
      process.exit(2);
    }
  }
  if (!existsSync(keyPath("attester"))) {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
    const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
    writeFileSync(keyPath("attester"), JSON.stringify([...seed, ...pub]), { mode: 0o600 });
  }
  const load = async (name: string) => {
    chmodSync(keyPath(name), 0o600);
    return kit.createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(keyPath(name), "utf8")) as number[]));
  };
  const trader = await load("trader");
  const keeper = await load("keeper");
  const attester = await load("attester");
  console.log(`devnet; Timeout ${t.TIMEOUT_PROGRAM_ID}; trader ${trader.address}, keeper ${keeper.address}, attester ${attester.address}`);

  const send = async (payer: typeof trader, ixs: import("@/lib/timeout").TxInstruction[], cu = 60_000) =>
    simulateThenSend({ rpc, payer, instructions: ixs, computeUnits: cu, priorityFeeMicroLamports: 1_000, blockhash: await rpc.latestBlockhash(), dryRun: false });
  const sigOf = (r: Awaited<ReturnType<typeof send>>) => ("signature" in r ? r.signature : undefined);
  const why = (r: Awaited<ReturnType<typeof send>>) => ("reason" in r ? r.reason : r.state);
  const account = async (a: string) =>
    (await rpc.call<{ value: { lamports: number; owner: string; data: [string, string] } | null }>("getAccountInfo", [a, { encoding: "base64", commitment: "confirmed" }])).value;
  const readPlay = async (a: string) => {
    const v = await account(a);
    return v ? { play: t.decodePlay(t.base64Decode(v.data[0])), lamports: BigInt(v.lamports), size: t.base64Decode(v.data[0]).length } : null;
  };
  const transferIx = (from: string, to: string, lamports: bigint): import("@/lib/timeout").TxInstruction => {
    const data = new Uint8Array(12);
    new DataView(data.buffer).setUint32(0, 2, true);
    new DataView(data.buffer).setBigUint64(4, lamports, true);
    return { programAddress: t.SYSTEM_PROGRAM_ID, accounts: [{ address: from, role: 3 }, { address: to, role: 1 }], data };
  };

  // Venue fixture: the SOL market at $150 and a 20 SOL long.
  const { orderbook, spline } = await t.stubMarketAddresses(ASSET_ID);
  const traderAccount = await t.stubTraderAddress(trader.address, 0);
  if (!(await account(orderbook)) || !(await account(traderAccount))) {
    console.error("The stub venue's market or trader account is missing: run pnpm onchain:devnet with the same OUT_DIR first.");
    process.exit(2);
  }
  const resetPosition = async () =>
    send(trader, [await t.stubSetMarkIx(trader.address, ASSET_ID, t.priceToTicks(MARK_USD, MARKET, "floor")), await t.stubSetPositionIx(trader.address, 0, POSITION_LOTS)]);
  {
    const r = await resetPosition();
    record({ id: "S0", finding: "setup", check: "stub SOL market at $150, trader long 20 SOL", ok: r.state === "confirmed", detail: why(r), signature: sigOf(r) });
    if (r.state !== "confirmed") return finish();
  }
  const exchange = await t.stubExchangeKeys();
  const market = { ...MARKET, orderbook, spline };

  const armIxs = async (playId: bigint, start: bigint, trigger: import("@/lib/timeout").Trigger) =>
    t.buildArmInstructions({
      owner: trader.address,
      traderAccount,
      market,
      playId,
      cutBaseLots: CUT_LOTS,
      restoreBaseLots: CUT_LOTS,
      windowStart: start,
      windowEnd: start + 240n,
      leadSecs: 0,
      restoreGraceSecs: 600,
      cutLimitTicks: t.priceToTicks(MARK_USD * 0.95, MARKET, "ceil"),
      restoreLimitTicks: t.priceToTicks(MARK_USD * 1.05, MARKET, "floor"),
      tipPerLegLamports: TIP,
      trigger,
      attester: trigger === t.Trigger.Clock ? undefined : attester.address,
    });
  const cancelAndRevoke = async (play: string, delegate: string, permission: string) =>
    send(trader, [t.buildCancelInstruction(trader.address, play), t.revokePermissionIx(trader.address, delegate, permission)], t.COMPUTE_UNIT_LIMITS.cancel + 20_000);

  // B7-02: a stranger pre-funds the play address, then the owner arms ------------
  const start = (await clusterTime(rpc)) + 10n;
  const plays: { label: string; note: string; trigger: import("@/lib/timeout").Trigger; dust: bigint; addresses?: import("@/lib/timeout").PlayAddresses; playId?: bigint }[] = [
    { label: "clock play", note: "less than the play's rent", trigger: t.Trigger.Clock, dust: 900_000n },
    { label: "odds play", note: "more than its rent plus tips", trigger: t.Trigger.Odds, dust: 5_000_000n },
  ];
  for (const [i, p] of plays.entries()) {
    p.playId = await t.newPlayIdFor(trader.address);
    const built = await armIxs(p.playId, start, p.trigger);
    p.addresses = built.addresses;
    const dust = await send(keeper, [transferIx(keeper.address, built.addresses.play, p.dust)], 1_000);
    record({ id: `B7-02.${i + 1}a`, finding: "B7-02", check: `a stranger sends ${Number(p.dust) / 1e9} SOL (${p.note}) to the ${p.label}'s address first`, ok: dust.state === "confirmed", detail: `${why(dust)}; the address now holds ${(await account(built.addresses.play))?.lamports ?? 0} lamports, owned by the system program`, signature: sigOf(dust) });
    const armed = await send(trader, built.instructions, t.COMPUTE_UNIT_LIMITS.arm);
    const after = await readPlay(built.addresses.play);
    const rent = BigInt(await rpc.call<number>("getMinimumBalanceForRentExemption", [after?.size ?? 0]));
    const need = rent + 2n * TIP;
    record({
      id: `B7-02.${i + 1}b`,
      finding: "B7-02",
      check: `the owner arms the ${p.label}`,
      ok: armed.state === "confirmed" && after?.play?.status === t.PlayStatus.Armed && after.lamports >= need && after.lamports === (p.dust > need ? p.dust : need),
      detail: `${why(armed)}; play status ${after?.play?.status} (1 = Armed), owned by Timeout; holds ${after?.lamports} lamports (rent + 2 tips = ${need}); flags 0x${after?.play?.flags.toString(16)}`,
      signature: sigOf(armed),
    });
    if (armed.state !== "confirmed") return finish();
  }
  const [clock, odds] = plays as Required<(typeof plays)[number]>[];

  // Wait for the window on the cluster's own clock.
  while ((await clusterTime(rpc)) < start + 2n) await sleep(2_000);

  // B7-03: a crank with someone else's delegate ----------------------------------
  {
    const ix = await t.buildCrankInstruction("cut", { keeper: keeper.address, owner: trader.address, playId: clock.playId, traderAccount, market, exchange });
    const sim = async (delegate: string) => {
      const accounts = ix.accounts.map((a, i) => (i === 2 ? { ...a, address: delegate } : a));
      return simulateThenSend({ rpc, payer: keeper, instructions: [{ ...ix, accounts }], computeUnits: t.COMPUTE_UNIT_LIMITS.cut, priorityFeeMicroLamports: 0, blockhash: await rpc.latestBlockhash(), dryRun: true });
    };
    for (const [n, [label, delegate]] of ([
      ["another play's delegate PDA", odds.addresses.delegate],
      ["the owner's wallet", trader.address],
    ] as const).entries()) {
      const r = await sim(delegate);
      const logs = "logs" in r ? r.logs : [];
      const venueCalled = logs.some((l) => l.includes(`Program ${t.STUB_VENUE} invoke`));
      record({ id: `B7-03.${n + 1}`, finding: "B7-03", check: `crank the clock play's cut with ${label} as its delegate (simulated)`, ok: r.state === "rejected" && /^AccountMismatch/.test(r.reason) && !venueCalled, detail: `${r.state}: "${why(r)}"; venue called: ${venueCalled ? "yes" : "no"}` });
    }
    const good = await sim(clock.addresses.delegate);
    record({ id: "B7-03.3", finding: "B7-03", check: "the same crank with the play's own delegate (simulated)", ok: good.state === "simulated", detail: good.state === "simulated" ? `would land (${good.unitsConsumed} CU)` : `${good.state}: ${why(good)}` });
  }
  {
    const r = await cancelAndRevoke(clock.addresses.play, clock.addresses.delegate, clock.addresses.permission);
    record({ id: "C1", finding: "cleanup", check: "owner cancels the clock play and revokes its permission", ok: r.state === "confirmed" && !(await account(clock.addresses.play)), detail: why(r), signature: sigOf(r) });
  }

  // B7-01 and B7-12: the keeper holds the attester key ------------------------------
  const spy = (s: typeof trader) => {
    const calls = { n: 0 };
    const signTransactions: typeof s.signTransactions = (txs, config) => (calls.n++, s.signTransactions(txs, config));
    return { wrapped: { ...s, signTransactions }, calls };
  };
  const kSpy = spy(keeper);
  const aSpy = spy(attester);
  const base = {
    rpc,
    keeper: kSpy.wrapped,
    attesters: [aSpy.wrapped],
    exchange,
    marketByOrderbook: (ob: string) => (ob === orderbook ? { orderbook, spline } : null),
    closeFinished: false,
    priorityFeeMicroLamports: 1_000,
  };
  const outcome = (r: Awaited<ReturnType<typeof runKeeperRound>>) => r.outcomes.find((o) => o.play === odds.addresses.play);
  const stillArmed = async () => (await readPlay(odds.addresses.play))?.play?.status === t.PlayStatus.Armed;
  const policies: [string, import("@/lib/timeout/server/keeper").KeeperDeps["approveAttested"]][] = [
    ["no policy", undefined],
    ["a policy that declines", () => false],
    ["a policy that throws", () => {
      throw new Error("odds feed down");
    }],
  ];
  for (const [n, [label, approveAttested]] of policies.entries()) {
    const before = aSpy.calls.n;
    const r = await runKeeperRound({ ...base, approveAttested, dryRun: false });
    const o = outcome(r);
    const held = r.awaitingAttester.includes(odds.addresses.play);
    const armed = await stillArmed();
    record({ id: `B7-01.${n + 1}`, finding: "B7-01", check: `keeper round (sending enabled) with the attester key and ${label}`, ok: !o && held && armed && aSpy.calls.n === before, detail: `odds play ${held ? "held as awaiting attester" : "NOT held"}; outcome ${o ? o.state : "none"}; attester signed ${aSpy.calls.n - before} times; play still Armed: ${armed}` });
  }
  {
    const onlyMine = (leg: { play: string }) => leg.play === odds.addresses.play;
    const k0 = kSpy.calls.n;
    const a0 = aSpy.calls.n;
    const r = await runKeeperRound({ ...base, approveAttested: onlyMine, dryRun: true });
    const o = outcome(r);
    const armed = await stillArmed();
    record({ id: "B7-12", finding: "B7-12", check: "keeper dry run of the approved attested cut", ok: o?.state === "simulated" && !("signature" in o) && kSpy.calls.n === k0 && aSpy.calls.n === a0 && armed, detail: `outcome ${o?.state}${o?.state === "simulated" ? ` (${o.unitsConsumed} CU)` : o && "reason" in o ? `: ${o.reason}` : ""}; signature returned: ${o && "signature" in o ? "yes" : "no"}; keeper signed ${kSpy.calls.n - k0}, attester signed ${aSpy.calls.n - a0} times; play still Armed: ${armed}` });

    const live = await runKeeperRound({ ...base, approveAttested: onlyMine, dryRun: false, maxActions: 16 });
    const lo = outcome(live);
    const after = await readPlay(odds.addresses.play);
    record({ id: "B7-01.4", finding: "B7-01", check: "the approved attested cut, sent", ok: lo?.state === "confirmed" && after?.play?.status === t.PlayStatus.Cut && aSpy.calls.n > a0, detail: `${lo?.state}${lo && "reason" in lo ? `: ${lo.reason}` : ""}; play status ${after?.play?.status} (2 = Cut); attester co-signed`, signature: lo && "signature" in lo ? lo.signature : undefined });
  }
  {
    const r = await cancelAndRevoke(odds.addresses.play, odds.addresses.delegate, odds.addresses.permission);
    const reset = await resetPosition();
    record({ id: "C2", finding: "cleanup", check: "owner cancels the odds play and revokes; position reset to 20 SOL", ok: r.state === "confirmed" && reset.state === "confirmed" && !(await account(odds.addresses.play)), detail: `${why(r)}; reset ${why(reset)}`, signature: sigOf(r) });
  }
  finish();
}

function finish(): never {
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n| # | Finding | Check | Result | Transaction |\n|---|---|---|---|---|`);
  for (const c of checks) console.log(`| ${c.id} | ${c.finding} | ${c.check} | **${c.ok ? "pass" : "FAIL"}**: ${c.detail} | ${c.signature ? `[\`${c.signature.slice(0, 6)}…${c.signature.slice(-4)}\`](${explorer(c.signature)})` : "-"} |`);
  const file = join(OUT, `audit-proof-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), rpc: RPC_URL, outcome: failed.length ? "fail" : "pass", checks }, null, 2));
  console.log(`\n${failed.length ? "FAIL" : "PASS"}: ${checks.length - failed.length}/${checks.length} checks\nproof: ${file}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
