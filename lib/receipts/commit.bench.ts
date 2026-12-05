import { createKeyPairSignerFromPrivateKeyBytes } from "@solana/kit";
import { expect, it } from "vitest";
import { MACRO_EVENTS } from "@/lib/events";
import { measure, report } from "@/lib/perf/bench";
import { buildCommitTx, canonicalJson, committedQuotes, memoFor, sha256Hex } from "./commit";
import type { EventSnapshot, QuotedLine } from "./model";

async function timeAsync(name: string, fn: () => Promise<unknown>, calls: number) {
  for (let i = 0; i < 10; i++) await fn();
  const s: number[] = [];
  for (let i = 0; i < calls; i++) {
    const t0 = performance.now();
    await fn();
    s.push(performance.now() - t0);
  }
  s.sort((a, b) => a - b);
  return { name, calls, meanMs: s.reduce((a, b) => a + b, 0) / calls, p50Ms: s[Math.floor(calls / 2)]!, p99Ms: s[Math.min(calls - 1, Math.floor(calls * 0.99))]!, heapDeltaKb: 0 };
}

it("Solana commitment benchmarks", async () => {
  const event = MACRO_EVENTS.find((e) => e.id === "fed-2026-12-09")!;
  // The live exchange's size: ~720 quoted positions.
  const lines: QuotedLine[] = Array.from({ length: 720 }, (_, i) => ({
    authority: `Wallet${String(i).padStart(38, "A")}` as QuotedLine["authority"],
    positionId: `w${i}:0:1:SOL`,
    symbol: ["SOL", "BTC", "ETH", "HYPE"][i % 4]!,
    side: i % 3 ? "long" : "short",
    size: 10 + i,
    notional: 1300 * (1 + (i % 50)),
    leverage: 2 + (i % 40),
    marginMode: i % 2 ? "isolated" : "cross",
    markPrice: 130.123456 + i / 1000,
    distance: 0.01 + (i % 90) / 1000,
    liquidationPrice: 120.5 + i / 997,
    withEvent: (i % 100) / 101,
    quiet: (i % 100) / 5001,
    crossMarginLabel: i % 2 ? null : "cross account",
  }));
  const snap = { v: 1, eventId: event.id, event, takenAt: event.releaseAt - 3_600_000, leadMinutes: 60, window: { start: 0, end: 1 }, inputs: {}, lines, market: [] } as unknown as EventSnapshot;
  const text = canonicalJson(committedQuotes(snap));
  const sha = await sha256Hex(text);
  const signer = await createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(7));
  const life = { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 100n };
  const results = [
    measure(`canonicalJson (720 quoted positions, ${(text.length / 1024).toFixed(0)} KB)`, () => canonicalJson(committedQuotes(snap)), { calls: 200 }),
    await timeAsync(`sha256Hex (${(text.length / 1024).toFixed(0)} KB, WebCrypto)`, () => sha256Hex(text), 500),
    await timeAsync("buildCommitTx (memo + compute budget, Ed25519 sign)", () => buildCommitTx(memoFor(event.id, sha), signer, life, 50_000), 500),
  ];
  console.log("\n" + report(results));
  expect(results[0]!.p50Ms).toBeLessThan(100);
});
