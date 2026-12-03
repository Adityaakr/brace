/**
 * Live mainnet check of the whole build path: Phoenix snapshot + orderbook,
 * Rise SDK instruction, compute budget, v0 compile and simulateTransaction.
 * Read-only: nothing is signed or sent. Opt in with BRACE_LIVE=1, e.g.
 *
 *   BRACE_LIVE=1 BRACE_LIVE_TRADER=<owner wallet> pnpm vitest run lib/trade/server/build.live.test.ts
 *
 * The default trader is a public Phoenix wallet holding isolated positions.
 */
import { describe, expect, it } from "vitest";
import { buildTransaction, getDefaultDeps } from "./build";

const LIVE = process.env.BRACE_LIVE === "1";
const TRADER = process.env.BRACE_LIVE_TRADER ?? "DtsRq1Qcouov1dziTu96YUmNn1tJytWVVFHdXZJfcGW3";

interface StatePos {
  symbol: string;
  basePositionLots: string;
}

async function firstIsolatedPosition() {
  // The public API rate-limits bursts; back off rather than fail the probe.
  let res = await fetch(`https://perp-api.phoenix.trade/v1/trader/state/${TRADER}`);
  for (let i = 0; res.status === 429 && i < 5; i++) {
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    res = await fetch(`https://perp-api.phoenix.trade/v1/trader/state/${TRADER}`);
  }
  if (!res.ok) throw new Error(`trader state ${res.status}`);
  const j = (await res.json()) as { snapshot: { subaccounts: { subaccountIndex: number; positions?: StatePos[] }[] } };
  for (const s of j.snapshot.subaccounts) {
    if (s.subaccountIndex === 0) continue;
    const p = (s.positions ?? []).find((x) => BigInt(x.basePositionLots) !== BigInt(0));
    if (p) {
      const m = (await (await fetch(`https://perp-api.phoenix.trade/v1/view/exchange/market/${p.symbol}`)).json()) as {
        baseLotsDecimals: number;
      };
      return { sub: s.subaccountIndex, symbol: p.symbol, long: BigInt(p.basePositionLots) > BigInt(0), lot: 10 ** -m.baseLotsDecimals };
    }
  }
  return null;
}

describe.runIf(LIVE)("live build + simulate (mainnet, read-only)", () => {
  it("builds and simulates a reduce-only cut on a real isolated position", { timeout: 60_000 }, async () => {
    const pos = await firstIsolatedPosition();
    expect(pos, "trader has an isolated position").not.toBeNull();
    const deps = getDefaultDeps();
    const r = await buildTransaction(
      {
        action: "order",
        authority: TRADER,
        symbol: pos!.symbol,
        subaccountIndex: pos!.sub,
        side: pos!.long ? "sell" : "buy",
        size: pos!.lot,
        reduceOnly: true,
        slippageBps: 200,
      },
      deps,
    );
    console.log(JSON.stringify({ ...r, transaction: `${r.transaction.length} b64 chars`, simulation: { ...r.simulation, logs: r.simulation.logs.length } }, null, 1));
    expect(r.transaction.length).toBeGreaterThan(100);
    expect(r.metrics.rpcCalls).toBeGreaterThan(0);

    // Second build of the same leg: caches are warm, only the simulation hits RPC.
    const warm = await buildTransaction(
      {
        action: "order",
        authority: TRADER,
        symbol: pos!.symbol,
        subaccountIndex: pos!.sub,
        side: pos!.long ? "sell" : "buy",
        size: pos!.lot,
        reduceOnly: true,
        slippageBps: 200,
      },
      deps,
    );
    console.log("warm", warm.metrics, warm.simulation.ok, warm.simulation.error);
    expect(warm.metrics.rpcCalls).toBeLessThanOrEqual(2);
  });
});
