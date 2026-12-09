/**
 * The full build path (Phoenix snapshot + book → Rise packet and instruction →
 * compute budget → v0 compile → simulate → decode) offline, from responses
 * recorded on mainnet: a reduce-only cut on a real isolated position.
 * Re-record: BRACE_RECORD=1 pnpm exec vitest run lib/trade/server/build.fixture.test.ts
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import { phoenixProxy, rpcRecorder, type Mode } from "../__fixtures__/recorder";
import { readTradeConfig } from "../config";
import { buildTransaction } from "./build";
import { checkAgainstBuild } from "./guard";
import { readTradeTag } from "@/lib/stats/trades";
import { createRpc } from "./rpc";
import { staticAccounts } from "./send";

const DIR = join(__dirname, "../__fixtures__/build");
const RPC_FILE = join(DIR, "rpc.json");
const MODE: Mode = process.env.BRACE_RECORD === "1" ? "record" : "replay";
const TRADER = process.env.BRACE_LIVE_TRADER ?? "DtsRq1Qcouov1dziTu96YUmNn1tJytWVVFHdXZJfcGW3";
const PHOENIX = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";

describe.skipIf(MODE === "replay" && !existsSync(RPC_FILE))(`build path from recorded mainnet responses (${MODE})`, () => {
  let proxy: Awaited<ReturnType<typeof phoenixProxy>>;
  beforeAll(async () => {
    proxy = await phoenixProxy({ dir: DIR, mode: MODE });
  });
  afterAll(() => proxy?.close());

  it("builds, compiles and simulates a reduce-only cut", { timeout: 300_000 }, async () => {
    const state = (await (await fetch(`${proxy.url}/v1/trader/state/${TRADER}`)).json()) as {
      snapshot: { subaccounts: { subaccountIndex: number; positions?: { symbol: string; basePositionLots: string }[] }[] };
    };
    const sub = state.snapshot.subaccounts.find((s) => s.subaccountIndex > 0 && s.positions?.length)!;
    expect(sub, "the recorded trader has an isolated position").toBeTruthy();
    const pos = sub.positions![0];
    const long = !pos.basePositionLots.startsWith("-");

    const config = readTradeConfig({ PHOENIX_API_URL: proxy.url });
    const rpc = rpcRecorder({ file: RPC_FILE, mode: MODE, live: MODE === "record" ? createRpc(config.rpcUrl) : undefined });
    const markets = (await (await fetch(`${proxy.url}/v1/view/exchange/markets`)).json()) as { symbol: string; baseLotsDecimals: number }[];
    const decimals = markets.find((m) => m.symbol === pos.symbol)?.baseLotsDecimals;
    expect(decimals).toBeTypeOf("number");

    // The build's token (lib/trade/server/guard.ts) needs a secret; a test one, restored after.
    const savedSecret = process.env.BRACE_ATTEST_SECRET;
    process.env.BRACE_ATTEST_SECRET = "fixture-test-secret-0123456789abcdef";
    const r = await buildTransaction(
      {
        action: "order",
        authority: TRADER,
        symbol: pos.symbol,
        subaccountIndex: sub.subaccountIndex,
        side: long ? "sell" : "buy",
        size: 10 ** -decimals!,
        reduceOnly: true,
        slippageBps: 200,
      },
      { config, rpc, now: () => performance.now() },
    );
    rpc.save();

    expect(r.simulation.ok, r.simulation.rawError ?? "").toBe(true);
    expect(r.simulation.unitsConsumed).toBeGreaterThan(50_000);
    expect(r.simulation.unitsConsumed).toBeLessThan(200_000);
    expect(r.summary).toMatch(/reduce-only/);
    expect(r.fill?.complete).toBe(true);
    expect(r.fill!.limitPrice).toBeCloseTo(r.fill!.avgPrice * (long ? 0.98 : 1.02), -1);
    expect(r.flight.routed).toBe(false);
    expect(r.metrics.rpcCalls).toBe(3);

    // The wire transaction: unsigned v0, fits a packet, only Phoenix + Compute Budget.
    const bytes = new Uint8Array(getBase64Encoder().encode(r.transaction));
    expect(bytes.length).toBeLessThanOrEqual(1232);
    const tx = getTransactionDecoder().decode(bytes);
    const { keys } = staticAccounts(tx.messageBytes as unknown as Uint8Array);
    expect(keys[0]).toBe(TRADER);
    expect(keys).toContain(PHOENIX);
    expect(keys).toContain(COMPUTE_BUDGET);

    // The relay accepts the build's own bytes against its token now (wall-clock expiry, not the build timer).
    expect(r.buildToken).toBeTruthy();
    const checked = await checkAgainstBuild(r.transaction, r.buildToken!);
    expect(checked).toMatchObject({ blockhashChanged: false });

    // Brace's trade log tag: what was built, for this wallet, bound to the fingerprint the relay checks.
    const tag = readTradeTag(r.record);
    expect(tag.p).toBe(TRADER);
    expect(tag.f).toBe(checked.fingerprint);
    expect(tag.d).toMatchObject({ venue: "phoenix", kind: "order", market: pos.symbol, side: long ? "sell" : "buy", orderType: "market", reduceOnly: true });
    expect(tag.d.builder).toBeUndefined();
    expect(tag.d.notional).toBeGreaterThan(0);
    if (savedSecret === undefined) delete process.env.BRACE_ATTEST_SECRET;
    else process.env.BRACE_ATTEST_SECRET = savedSecret;
  });
});
