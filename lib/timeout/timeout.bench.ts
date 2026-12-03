import { describe, expect, it } from "vitest";
import { JOBS_TEST_EVENT, solLong20x } from "@/lib/odds/fixtures";
import { measure, report, type BenchResult } from "@/lib/perf/bench";
import golden from "./__fixtures__/golden.json";
import { decodePlay } from "./account";
import { base58Decode, fromHex } from "./bytes";
import { DELEGATE_SEED, PERMISSION_SEED, PHOENIX_PROGRAM_ID, PLAY_SEED, TIMEOUT_PROGRAM_ID, Trigger } from "./constants";
import { encodeArmData, encodeMarketOrderData, playAddresses, u64Le } from "./instructions";
import { createProgramAddress, isOnCurve } from "./pda";
import { buildTimeoutTicket } from "./ticket";

async function measureAsync(name: string, fn: () => Promise<unknown>, calls = 200): Promise<BenchResult> {
  for (let i = 0; i < 20; i++) await fn();
  const heap0 = process.memoryUsage().heapUsed;
  const samples = new Float64Array(calls);
  for (let i = 0; i < calls; i++) {
    const t0 = performance.now();
    await fn();
    samples[i] = performance.now() - t0;
  }
  const sorted = Float64Array.from(samples).sort();
  return {
    name,
    calls,
    meanMs: samples.reduce((a, b) => a + b, 0) / calls,
    p50Ms: sorted[Math.floor(calls * 0.5)],
    p99Ms: sorted[Math.min(calls - 1, Math.floor(calls * 0.99))],
    heapDeltaKb: (process.memoryUsage().heapUsed - heap0) / 1024,
  };
}

/** The naive path: find_program_address from scratch, no memo. */
async function findUncached(seeds: (string | Uint8Array)[], program: string): Promise<[string, number]> {
  for (let bump = 255; bump >= 0; bump--) {
    const a = await createProgramAddress([...seeds, Uint8Array.of(bump)], program);
    if (a) return [a, bump];
  }
  throw new Error("no bump");
}

async function playAddressesUncached(owner: string, playId: bigint) {
  const ownerBytes = base58Decode(owner);
  const [play] = await findUncached([PLAY_SEED, ownerBytes, u64Le(playId)], TIMEOUT_PROGRAM_ID);
  const [delegate] = await findUncached([DELEGATE_SEED, base58Decode(play)], TIMEOUT_PROGRAM_ID);
  return findUncached([PERMISSION_SEED, ownerBytes, base58Decode(delegate)], PHOENIX_PROGRAM_ID);
}

describe.skipIf(!process.env.BENCH)("timeout client bench", () => {
  it("measures", async () => {
    const owner = golden.owner;
    const playId = BigInt(golden.playId);
    let n = 0n;
    const results: BenchResult[] = [
      await measureAsync("play+delegate+permission PDAs, uncached (before)", () => playAddressesUncached(owner, playId + n++)),
      await measureAsync("play+delegate+permission PDAs, memoised (after)", () => playAddresses(owner, playId)),
      measure("isOnCurve (one ed25519 decompress check)", () => isOnCurve(base58Decode(golden.owner)), { calls: 2_000 }),
      measure(
        "encode arm data",
        () =>
          encodeArmData(
            {
              owner,
              traderAccount: owner,
              market: { symbol: "SOL", assetId: 2, orderbook: owner, spline: owner, tickSize: 10, baseLotsDecimals: 2, takerFee: 0.00035 },
              playId,
              cutBaseLots: 1n,
              restoreBaseLots: 1n,
              windowStart: 1n,
              windowEnd: 2n,
              leadSecs: 0,
              restoreGraceSecs: 60,
              cutLimitTicks: 1n,
              restoreLimitTicks: 1n,
              tipPerLegLamports: 1n,
              trigger: Trigger.Clock,
            },
            254,
            254,
          ),
        { calls: 10_000 },
      ),
      measure(
        "encode Phoenix market order data",
        () => encodeMarketOrderData({ side: "ask", priceInTicks: 1n, numBaseLots: 1n, reduceOnly: true }),
        { calls: 10_000 },
      ),
      measure("decode play account (320 B)", () => decodePlay(fromHex(golden.playAccount)), { calls: 10_000 }),
      measure(
        "Timeout ticket (sizing, fees, bounds, liq odds before/after)",
        () =>
          buildTimeoutTicket(
            solLong20x(),
            { tickSize: 10, baseLotsDecimals: 2, takerFee: 0.00035 },
            JOBS_TEST_EVENT,
            { nowMs: 0 },
          ),
        { calls: 2_000 },
      ),
    ];
    console.log(report(results));
    expect(results[1].meanMs).toBeLessThan(results[0].meanMs);
  }, 60_000);
});
