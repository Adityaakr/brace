/**
 * Phoenix has no devnet, so its actions cannot be sent on a test cluster.
 * This builds every Phoenix action the app offers through the same code as
 * POST /api/trade/build (buildTransaction: Phoenix SDK or instruction API,
 * compute budget, v0 compile, simulateTransaction on the exact bytes) against
 * mainnet, and checks the result. It never signs and never sends: nothing in
 * this file can, and simulation runs with sigVerify off.
 *
 *   pnpm onchain:phoenix-sim
 *
 * Wallets (public data, read-only; override with PHOENIX_SIM_CROSS / PHOENIX_SIM_ISOLATED):
 *   cross     a Phoenix wallet with a cross position and collateral
 *   isolated  a Phoenix wallet with isolated subaccounts
 *   fresh     a new key that never held SOL or a Phoenix account
 * A check passes when the build returns a transaction and either the
 * simulation succeeds or it fails with a specific sentence (not the generic
 * fallback) where failing is the expected outcome.
 *
 * Env: SOLANA_RPC_URL (mainnet; default the public endpoint), OUT_DIR (default .devnet/onchain).
 * Exit: 0 all checks passed, 1 a check failed, 2 refused to run (not mainnet).
 */
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const OUT = resolve(process.env.OUT_DIR ?? ".devnet/onchain");
const CROSS = process.env.PHOENIX_SIM_CROSS ?? "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";
const ISOLATED = process.env.PHOENIX_SIM_ISOLATED ?? "DtsRq1Qcouov1dziTu96YUmNn1tJytWVVFHdXZJfcGW3";
const API = process.env.PHOENIX_API_URL ?? "https://perp-api.phoenix.trade";

interface Row {
  id: string;
  action: string;
  wallet: string;
  ok: boolean;
  simulation: string;
  units: number | null;
  detail: string;
}
const rows: Row[] = [];
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T>(url: string): Promise<T> {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (res.ok) return (await res.json()) as T;
    if (res.status !== 429 || i >= 5) throw new Error(`${url}: HTTP ${res.status}`);
    await sleep(1_000 * 2 ** i);
  }
}

interface Sub {
  subaccountIndex: number;
  collateral: string;
  positions?: { symbol: string; basePositionLots: string }[];
}

async function main() {
  const { buildTransaction, getDefaultDeps } = await import("@/lib/trade/server/build");
  const { SIMULATION_FAILED } = await import("@/lib/trade/errors");
  const { orderbook } = await import("@/lib/trade/server/phoenix");
  const deps = getDefaultDeps();
  const genesis = await deps.rpc.call<string>("getGenesisHash", []);
  if (genesis !== MAINNET_GENESIS) {
    console.error(`Refusing to run: Phoenix lives on mainnet, and this RPC's genesis is ${genesis}.`);
    process.exit(2);
  }
  console.log("Phoenix on mainnet: build + simulate only. Nothing is signed or sent.\n");

  type Req = Parameters<typeof buildTransaction>[0];
  /** expect: "ok" (simulation must pass) or "refused" (must fail with a specific sentence). */
  const check = async (id: string, action: string, req: Req, expect: "ok" | "refused" | "either") => {
    try {
      const r = await buildTransaction(req, deps);
      const sim = r.simulation;
      const specific = !sim.ok && !!sim.error && sim.error !== SIMULATION_FAILED;
      const ok = r.transaction.length > 100 && (expect === "ok" ? sim.ok : expect === "refused" ? specific : sim.ok || specific);
      rows.push({ id, action, wallet: short(req.authority), ok, simulation: sim.ok ? "ok" : "refused", units: sim.unitsConsumed, detail: sim.ok ? r.summary : `user sees: "${sim.error}"${sim.rawError ? ` (${sim.rawError.slice(0, 80)})` : ""}` });
    } catch (e) {
      // A refusal before simulation (bad input, Phoenix said no) is a TradeError with a sentence.
      const msg = e instanceof Error ? e.message : String(e);
      const named = (e as { name?: string }).name === "TradeError";
      rows.push({ id, action, wallet: short(req.authority), ok: expect !== "ok" && named, simulation: "not built", units: null, detail: `${named ? "refused before simulation" : "ERROR"}: "${msg}"` });
    }
    const last = rows.at(-1)!;
    console.log(`${last.ok ? "✓" : "✗"} [${id}] ${action} (${last.wallet}): ${last.simulation}${last.units ? `, ${last.units} CU` : ""}; ${last.detail}`);
    await sleep(400); // Phoenix's public API is rate-limited.
  };

  // The cross wallet: an open position on subaccount 0.
  const cross = await getJson<{ snapshot: { subaccounts: Sub[] } }>(`${API}/v1/trader/state/${CROSS}`);
  const crossPos = cross.snapshot.subaccounts.find((s) => s.subaccountIndex === 0)?.positions?.find((p) => p.symbol === "SOL") ?? cross.snapshot.subaccounts[0]?.positions?.[0];
  if (!crossPos) throw new Error(`${CROSS} holds no cross position; set PHOENIX_SIM_CROSS.`);
  const symbol = crossPos.symbol;
  const long = BigInt(crossPos.basePositionLots) > 0n;
  const market = await getJson<{ baseLotsDecimals: number }>(`${API}/v1/view/exchange/market/${symbol}`);
  const lot = 10 ** -market.baseLotsDecimals;
  const book = await orderbook(deps.config, symbol);
  const mid = book.mid ?? book.bids[0]?.[0];
  if (!mid) throw new Error(`No ${symbol} price right now.`);
  const closeSide = long ? "sell" : "buy";
  const base = { authority: CROSS, symbol, subaccountIndex: 0 };

  await check("P1", `Market order, reduce-only, smallest lot of the ${symbol} ${long ? "long" : "short"}`, { action: "order", ...base, side: closeSide, size: lot, reduceOnly: true, slippageBps: 100 }, "ok");
  await check("P2", "Limit order, post-only, reduce-only, 20% away from mid", { action: "order", ...base, side: closeSide, size: lot, reduceOnly: true, slippageBps: 100, orderType: "limit", postOnly: true, price: +(long ? mid * 1.2 : mid * 0.8).toPrecision(6) }, "ok");
  await check("P3", `Cancel every ${symbol} order`, { action: "cancel", ...base, orders: "all" }, "ok");
  await check("P4", "Take profit and stop loss on the whole position", { action: "tpsl", ...base, positionSide: long ? "long" : "short", takeProfit: +(long ? mid * 1.5 : mid * 0.5).toPrecision(6), stopLoss: +(long ? mid * 0.5 : mid * 1.5).toPrecision(6) }, "ok");
  await check("P5", "Withdraw $1 USDC from cross margin", { action: "withdraw", authority: CROSS, amount: 1 }, "ok");
  await check("P6", "Deposit $1 USDC into cross margin", { action: "deposit", authority: CROSS, amount: 1 }, "either");

  // The isolated wallet: move margin between cross and an isolated subaccount.
  const iso = await getJson<{ snapshot: { subaccounts: Sub[] } }>(`${API}/v1/trader/state/${ISOLATED}`);
  const sub = iso.snapshot.subaccounts.find((s) => s.subaccountIndex > 0 && (s.positions?.length ?? 0) > 0);
  if (sub) {
    await check("P7", `Move $1 from cross into isolated subaccount ${sub.subaccountIndex}`, { action: "transfer", authority: ISOLATED, fromSubaccount: 0, toSubaccount: sub.subaccountIndex, amount: 1 }, "ok");
    await check("P7b", `Move $1 from isolated subaccount ${sub.subaccountIndex} back to cross`, { action: "transfer", authority: ISOLATED, fromSubaccount: sub.subaccountIndex, toSubaccount: 0, amount: 1 }, "either");
    const p = sub.positions![0];
    const isoMarket = await getJson<{ baseLotsDecimals: number }>(`${API}/v1/view/exchange/market/${p.symbol}`);
    await check("P8", `Reduce-only cut on an isolated ${p.symbol} position`, { action: "order", authority: ISOLATED, symbol: p.symbol, subaccountIndex: sub.subaccountIndex, side: BigInt(p.basePositionLots) > 0n ? "sell" : "buy", size: 10 ** -isoMarket.baseLotsDecimals, reduceOnly: true, slippageBps: 200 }, "ok");
  }

  // A brand-new wallet: every path must refuse with a sentence, not a raw code.
  const { publicKey } = generateKeyPairSync("ed25519");
  const { getBase58Decoder } = await import("@solana/kit");
  const fresh = getBase58Decoder().decode(new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(-32)));
  await check("F1", "New wallet (0 SOL, no Phoenix account): market order", { action: "order", authority: fresh, symbol, subaccountIndex: 0, side: "buy", size: lot, reduceOnly: false, slippageBps: 100 }, "refused");
  await check("F2", "New wallet: withdraw", { action: "withdraw", authority: fresh, amount: 1 }, "refused");
  await check("F3", "New wallet: activate the Phoenix account (Phoenix co-signs on send)", { action: "activate", authority: fresh }, "either");
  await check("F4", "Order above the slippage cap Brace allows", { action: "order", ...base, side: closeSide, size: lot, reduceOnly: true, slippageBps: 5_000 }, "refused");

  const failed = rows.filter((r) => !r.ok);
  console.log(`\n| # | Action | Wallet | Simulation | CU | Result |\n|---|---|---|---|---|---|`);
  for (const r of rows) console.log(`| ${r.id} | ${r.action} | ${r.wallet} | ${r.simulation} | ${r.units ?? "-"} | ${r.ok ? "**pass**" : "**FAIL**"}: ${r.detail.replace(/\|/g, "/")} |`);
  console.log(`\n${failed.length === 0 ? "PASS" : "FAIL"}: ${rows.length - failed.length}/${rows.length} checks (mainnet, simulated, nothing sent)`);
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `phoenix-sim-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ outcome: failed.length === 0 ? "pass" : "fail", network: "mainnet (simulate only)", at: new Date().toISOString(), rows }, null, 2));
  console.log(`proof: ${file}`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
