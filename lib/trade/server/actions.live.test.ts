/**
 * Every terminal action, built and simulated against mainnet for a real
 * Phoenix trader. Read-only: simulation uses sigVerify:false, nothing is
 * signed or sent. Run: BRACE_LIVE=1 pnpm exec vitest run lib/trade/server/actions.live.test.ts
 * BRACE_LIVE_TRADER picks the wallet (default: a large cross account).
 */
import { describe, expect, it } from "vitest";
import type { BuildRequest } from "../types";
import { buildTransaction, getDefaultDeps } from "./build";

const LIVE = process.env.BRACE_LIVE === "1";
const TRADER = process.env.BRACE_LIVE_TRADER ?? "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";

async function state() {
  const r = await fetch(`https://perp-api.phoenix.trade/v1/trader/state/${TRADER}`);
  return (await r.json()) as {
    snapshot: { subaccounts: { subaccountIndex: number; positions?: { symbol: string; basePositionLots: string }[] }[] };
  };
}

async function run(req: BuildRequest) {
  const r = await buildTransaction(req, getDefaultDeps());
  // Visible in the test log: what simulated, how much compute, and why not.
  console.log(`[${req.action}${"orderType" in req && req.orderType ? `/${req.orderType}` : ""}]`, r.simulation.ok ? "ok" : "FAIL", r.simulation.unitsConsumed, r.summary, r.simulation.error ?? "", r.notes ?? "");
  return r;
}

describe.skipIf(!LIVE)("terminal actions on mainnet (simulation only)", () => {
  it("post-only limit far from the market, then cancel all", { timeout: 60_000 }, async () => {
    const mid = (await (await fetch("https://perp-api.phoenix.trade/v1/view/orderbook/SOL")).json()) as { bids: [number, number][] };
    const r = await run({
      action: "order", orderType: "limit", authority: TRADER, symbol: "SOL", subaccountIndex: 0, side: "buy",
      size: 0.1, price: Math.round(mid.bids[0][0] * 0.7 * 100) / 100, postOnly: true, reduceOnly: false, slippageBps: 50,
    });
    expect(r.simulation.ok, r.simulation.rawError ?? "").toBe(true);
    const c = await run({ action: "cancel", authority: TRADER, symbol: "SOL", subaccountIndex: 0, orders: "all" });
    expect(c.simulation.ok, c.simulation.rawError ?? "").toBe(true);
  });

  it("market order on cross with TP/SL", { timeout: 60_000 }, async () => {
    const r = await run({
      action: "order", authority: TRADER, symbol: "SOL", subaccountIndex: 0, side: "buy", size: 0.1, reduceOnly: false,
      slippageBps: 100, takeProfit: 500, stopLoss: 1,
    });
    expect(r.simulation.unitsConsumed).toBeGreaterThan(0);
  });

  it("new isolated market position", { timeout: 60_000 }, async () => {
    const r = await run({
      action: "order", authority: TRADER, symbol: "SOL", subaccountIndex: 0, side: "buy", size: 0.1, reduceOnly: false,
      slippageBps: 100, isolatedCollateral: 2,
    });
    expect(r.simulation.unitsConsumed).toBeGreaterThan(0);
  });

  it("TP/SL on an existing cross position", { timeout: 60_000 }, async () => {
    const s = await state();
    const cross = s.snapshot.subaccounts.find((x) => x.subaccountIndex === 0);
    const pos = cross?.positions?.find((p) => p.symbol === "SOL") ?? cross?.positions?.[0];
    if (!pos) return;
    const long = !pos.basePositionLots.startsWith("-");
    const mark = (await (await fetch(`https://perp-api.phoenix.trade/v1/market/${pos.symbol}/stats/latest`)).json()) as { mark_price: number };
    const r = await run({
      action: "tpsl", authority: TRADER, symbol: pos.symbol, subaccountIndex: 0, positionSide: long ? "long" : "short",
      takeProfit: mark.mark_price * (long ? 3 : 0.3), stopLoss: mark.mark_price * (long ? 0.3 : 3),
    });
    expect(r.simulation.unitsConsumed).toBeGreaterThan(0);
  });

  it("withdraw and deposit", { timeout: 60_000 }, async () => {
    const w = await run({ action: "withdraw", authority: TRADER, amount: 1 });
    expect(w.simulation.unitsConsumed).toBeGreaterThan(0);
    const d = await run({ action: "deposit", authority: TRADER, amount: 1 });
    expect(d.summary).toMatch(/Deposit/);
  });

  it("activation for a fresh wallet builds Phoenix's onboarding transaction", { timeout: 60_000 }, async () => {
    const r = await run({ action: "activate", authority: "ZoHLb6XApHtgW1DrD72NpSSeVXCwyn9xzvtZdW7AdLi" });
    expect(r.relay).toBe("phoenix-onboard");
  });
});
