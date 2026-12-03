/**
 * Forked-validator tests: a local surfpool fork of mainnet. Opt in with
 * BRACE_FORK_RPC (`pnpm trade:fork` starts surfpool and sets it). The keys are
 * generated here and live only on the fork; nothing is sent to mainnet.
 *
 *  - relay: a signed transaction goes through the same allowlist + send +
 *    confirm loop /api/trade/send uses, against a real validator, for both a
 *    landing transaction and one that fails on chain;
 *  - build: a real trader's reduce-only cut is compiled and simulated against
 *    forked mainnet state (accounts fetched lazily from mainnet, read-only).
 */
import { describe, expect, it } from "vitest";
import {
  address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
} from "@solana/kit";
import { join } from "node:path";
import { phoenixProxy } from "../__fixtures__/recorder";
import { readTradeConfig } from "../config";
import { buildTransaction, computeBudgetIxs } from "./build";
import { createRpc } from "./rpc";
import { inspectSigned, sendAndConfirm } from "./send";

const FORK = process.env.BRACE_FORK_RPC;
const TRADER = process.env.BRACE_LIVE_TRADER ?? "DtsRq1Qcouov1dziTu96YUmNn1tJytWVVFHdXZJfcGW3";
const PHOENIX = address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");

describe.skipIf(!FORK)("forked validator (surfpool)", () => {
  const rpc = createRpc(FORK ?? "http://127.0.0.1:18899");

  async function fundedSigner() {
    const signer = await generateKeyPairSigner();
    await rpc.call("requestAirdrop", [signer.address, 1_000_000_000]);
    for (let i = 0; i < 40; i++) {
      const b = await rpc.call<{ value: number }>("getBalance", [signer.address, { commitment: "confirmed" }]);
      if (b.value > 0) return signer;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("airdrop did not land on the fork");
  }

  async function signed(ixs: Instruction[]) {
    const signer = await fundedSigner();
    const bh = await rpc.call<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [
      { commitment: "confirmed" },
    ]);
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(signer, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: bh.value.blockhash as never, lastValidBlockHeight: BigInt(bh.value.lastValidBlockHeight) },
          m,
        ),
      (m) => appendTransactionMessageInstructions(ixs, m),
    );
    const tx = getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(msg));
    return { tx, lastValidBlockHeight: BigInt(bh.value.lastValidBlockHeight) };
  }

  it("relays and confirms a signed transaction", { timeout: 60_000 }, async () => {
    const { tx, lastValidBlockHeight } = await signed(computeBudgetIxs(50_000, 1_000));
    const { signature } = inspectSigned(tx);
    const metrics = { calls: 0 };
    const status = await sendAndConfirm(rpc, tx, signature, { lastValidBlockHeight, pollMs: 400 }, metrics);
    expect(status.state).toBe("confirmed");
    console.log(`fork relay: confirmed in ${metrics.calls} RPC calls`);
  });

  it("never reports a failing transaction as confirmed, and gives up on time", { timeout: 30_000 }, async () => {
    // A garbage Phoenix instruction: allowlisted, lands, and fails in the program.
    const { tx, lastValidBlockHeight } = await signed([
      ...computeBudgetIxs(50_000, 1_000),
      { programAddress: PHOENIX, data: new Uint8Array([255, 1, 2, 3]) },
    ]);
    const { signature } = inspectSigned(tx);
    const t0 = Date.now();
    const status = await sendAndConfirm(rpc, tx, signature, { lastValidBlockHeight, pollMs: 400, timeoutMs: 8_000 });
    // Mainnet records the failure ("failed"); surfpool sometimes drops it instead, so it can expire.
    console.log(`fork failing tx: ${status.state} after ${Date.now() - t0} ms (deadline 8000)`);
    expect(["failed", "expired"]).toContain(status.state);
    expect(Date.now() - t0).toBeLessThan(15_000);
  });

  it("builds and simulates a real reduce-only cut against forked mainnet state", { timeout: 90_000 }, async () => {
    // Phoenix REST from the recorded fixtures (the public API rate-limits); chain state from the fork.
    const proxy = await phoenixProxy({ dir: join(__dirname, "../__fixtures__/build"), mode: "replay" });
    try {
      const state = (await (await fetch(`${proxy.url}/v1/trader/state/${TRADER}`)).json()) as {
        snapshot: { subaccounts: { subaccountIndex: number; positions?: { symbol: string; basePositionLots: string }[] }[] };
      };
      const sub = state.snapshot.subaccounts.find((s) => s.subaccountIndex > 0 && s.positions?.length)!;
      const pos = sub.positions![0];
      const long = !pos.basePositionLots.startsWith("-");
      const markets = (await (await fetch(`${proxy.url}/v1/view/exchange/markets`)).json()) as { symbol: string; baseLotsDecimals: number }[];
      const decimals = markets.find((m) => m.symbol === pos.symbol)!.baseLotsDecimals;
      const config = readTradeConfig({ SOLANA_RPC_URL: FORK, PHOENIX_API_URL: proxy.url });
      const r = await buildTransaction(
        {
          action: "order",
          authority: TRADER,
          symbol: pos.symbol,
          subaccountIndex: sub.subaccountIndex,
          side: long ? "sell" : "buy",
          size: 10 ** -decimals,
          reduceOnly: true,
          slippageBps: 200,
        },
        { config, rpc, now: () => performance.now() },
      );
      console.log(`fork build: ${r.summary}; sim ${r.simulation.ok ? "ok" : r.simulation.error}, ${r.simulation.unitsConsumed} CU, ${r.metrics.buildMs} ms`);
      if (r.simulation.rawError?.includes("InvalidProgramForExecution")) {
        // surfpool 1.0 cannot load Phoenix Eternal's mainnet binary (it fails before
        // executing, 0 CU). The same build simulates OK on mainnet (build.live.test.ts)
        // and brace-timeout runs this binary in LiteSVM; the relay tests above still run here.
        console.warn("fork build: this surfpool cannot execute Phoenix; build compiled, simulation skipped");
        expect(r.summary).toMatch(/reduce-only/);
        return;
      }
      if (!r.simulation.ok) console.log("raw:", r.simulation.rawError, r.simulation.logs.slice(-8));
      expect(r.simulation.ok).toBe(true);
    } finally {
      await proxy.close();
    }
  });
});
