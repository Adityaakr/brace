import { createKeyPairSignerFromPrivateKeyBytes, getAddressEncoder, getBase58Decoder, getTransactionDecoder, type KeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { RpcClient } from "@/lib/trade/server/rpc";
import type { EventDef } from "@/lib/types";

import {
  canonicalJson,
  clusterOf,
  type CommitDeps,
  type Commitment,
  committedQuotes,
  commitDepsFromEnv,
  ensureCommitted,
  landedBeforeRelease,
  memoFor,
  parseCommitSecret,
  parseMemo,
  SEND_CUTOFF_MS,
  settleCommitment,
  sha256Hex,
  solscanTx,
} from "./commit";
import type { EventSnapshot } from "./model";
import { KEYS, memoryStore } from "./store";
import { tick, type TickDeps } from "./tick";

const MIN = 60_000;
const RELEASE = Date.UTC(2026, 11, 9, 19, 0);
const FED: EventDef = {
  id: "fed-2026-12-09",
  kind: "fomc",
  title: "FOMC decision",
  short: "Fed",
  releaseAt: RELEASE,
  sourceZone: "America/New_York",
  source: { name: "Federal Reserve", url: "https://www.federalreserve.gov" },
  moves: ["crypto"],
};

function snapshot(takenAt: number, withEvent = 0.12): EventSnapshot {
  return {
    v: 1,
    eventId: FED.id,
    event: FED,
    takenAt,
    leadMinutes: Math.round((RELEASE - takenAt) / MIN),
    window: { start: RELEASE - 30 * MIN, end: RELEASE + 60 * MIN },
    inputs: {},
    lines: [
      {
        authority: "WalletAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" as EventSnapshot["lines"][number]["authority"],
        positionId: "a:0:1:SOL",
        symbol: "SOL",
        side: "long",
        size: 100,
        notional: 13_000,
        leverage: 20,
        marginMode: "isolated",
        markPrice: 130,
        distance: 0.04,
        liquidationPrice: 124.8,
        withEvent,
        quiet: 0.01,
        crossMarginLabel: null,
      },
    ],
    board: {} as EventSnapshot["board"],
    market: [],
    coverage: {} as EventSnapshot["coverage"],
    errors: ["run-specific: not committed"],
    perf: { runtimeMs: 1234, io: { calls: 9 } as EventSnapshot["perf"]["io"], quoteMs: 3 },
  };
}

async function testSigner(): Promise<{ signer: KeyPairSigner; secret: Uint8Array }> {
  const seed = new Uint8Array(32).map((_, i) => i + 1);
  const signer = await createKeyPairSignerFromPrivateKeyBytes(seed, true);
  const secret = new Uint8Array(64);
  secret.set(seed, 0);
  secret.set(getAddressEncoder().encode(signer.address), 32);
  return { signer, secret };
}

type Land = "confirmed" | "never" | "fail";

/**
 * A Solana RPC that never touches the network: records sends, and lands them
 * (or not) as `chain.land` says, at block height `chain.height` and block
 * time `chain.blockTime`. Each send's blockhash expires past height 100.
 */
function fakeRpc(land: Land = "confirmed") {
  const sent: string[] = [];
  const chain = { land, height: 50, blockTime: RELEASE - 30 * MIN, sendErrors: false, blockTimeFails: false };
  const rpc: RpcClient = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      if (method === "sendTransaction") {
        sent.push(params[0] as string);
        // The network took it, but the RPC's answer was an error.
        if (chain.sendErrors) throw new Error("RPC timeout");
        return "sig" as T;
      }
      if (method === "getSignatureStatuses") {
        if (!sent.length || chain.land === "never") return { value: [null] } as T;
        return { value: [chain.land === "fail" ? { slot: 7, err: { InstructionError: [0, "Custom"] }, confirmationStatus: "processed" } : { slot: 321, err: null, confirmationStatus: "confirmed" }] } as T;
      }
      if (method === "getBlockHeight") return chain.height as T;
      if (method === "getBlockTime") {
        if (chain.blockTimeFails) throw new Error("getBlockTime unavailable");
        return Math.floor(chain.blockTime / 1000) as T;
      }
      throw new Error(`unexpected ${method}`);
    },
    async latestBlockhash() {
      return { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 100n };
    },
    async priorityFee() {
      return 0;
    },
  };
  return { rpc, sent, chain };
}

type TestDeps = CommitDeps & { sent: string[]; chain: ReturnType<typeof fakeRpc>["chain"]; at: number };

/** Commit deps on a fake chain, with a wall clock the test sets (`d.at`). */
async function deps(land: Land = "confirmed"): Promise<TestDeps> {
  const { rpc, sent, chain } = fakeRpc(land);
  const { signer } = await testSigner();
  const d: TestDeps = { rpc, sent, chain, at: 0, signer: async () => signer, cluster: "mainnet", priorityMicroLamports: 10_000, sleep: async () => {}, timeoutMs: 30 };
  d.now = () => d.at;
  return d;
}

/** Distinct transactions sent (a rebroadcast resends the same bytes). */
const txs = (d: TestDeps) => new Set(d.sent).size;

/** ensureCommitted as a tick at `t` whose wall clock also reads `t`. */
function ensureAt(snap: EventSnapshot, store: ReturnType<typeof memoryStore>, d: TestDeps, t: number) {
  d.at = t;
  return ensureCommitted(snap, store, d, t);
}

describe("canonical JSON and the hash", () => {
  it("is independent of key order and drops undefined members", () => {
    expect(canonicalJson({ b: 1, a: [3, { d: undefined, c: "x" }], e: null })).toBe('{"a":[3,{"c":"x"}],"b":1,"e":null}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
    expect(canonicalJson([NaN, Infinity, 1e21, 0.1, -0, undefined])).toBe("[null,null,1e+21,0.1,0,null]");
  });

  it("survives a JSON round trip unchanged, so the stored payload re-hashes to the committed hash", () => {
    const p = committedQuotes(snapshot(RELEASE - 60 * MIN));
    expect(canonicalJson(JSON.parse(JSON.stringify(p)))).toBe(canonicalJson(p));
  });

  it("hashes with SHA-256 (NIST vector)", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("commits quotes and inputs only, never run-specific fields", () => {
    const p = committedQuotes(snapshot(RELEASE - 60 * MIN));
    expect(Object.keys(p).sort()).toEqual(["eventId", "inputs", "kind", "leadMinutes", "lines", "market", "releaseAt", "takenAt", "title", "v", "window"]);
  });

  it("writes and reads the memo format", () => {
    const sha = "a".repeat(64);
    expect(memoFor(FED.id, sha)).toBe(`brace:quotes:v1:fed-2026-12-09:${sha}`);
    expect(parseMemo(memoFor(FED.id, sha))).toEqual({ eventId: FED.id, sha256: sha });
    expect(parseMemo("brace:quotes:v1:fed:short")).toBeNull();
  });

  it("links Solscan per cluster", () => {
    expect(solscanTx("S")).toBe("https://solscan.io/tx/S");
    expect(solscanTx("S", "devnet")).toBe("https://solscan.io/tx/S?cluster=devnet");
  });
});

describe("the commit key", () => {
  it("reads a Solana CLI keypair array or base58, and refuses anything else", async () => {
    const { secret, signer } = await testSigner();
    expect(parseCommitSecret(JSON.stringify([...secret]))).toEqual(secret);
    expect(parseCommitSecret(getBase58Decoder().decode(secret))).toEqual(secret);
    expect(() => parseCommitSecret("[1,2,3]")).toThrow(/64 bytes/);
    expect(() => parseCommitSecret("not-base58-0OIl")).toThrow(/BRACE_COMMIT_SECRET_KEY/);
    // A malformed array never echoes key bytes in the error (it reaches cron output and ops alerts).
    const bad = `[${[...secret].slice(0, 20).join(",")},,${[...secret].slice(20).join(",")}]`;
    const msg = (() => {
      try {
        parseCommitSecret(bad);
        return "";
      } catch (e) {
        return (e as Error).message;
      }
    })();
    expect(msg).toBe("BRACE_COMMIT_SECRET_KEY: not a valid JSON byte array");
    const d = commitDepsFromEnv(fakeRpc().rpc, "https://rpc.example", { BRACE_COMMIT_SECRET_KEY: JSON.stringify([...secret]) });
    expect((await d!.signer()).address).toBe(signer.address);
    expect(commitDepsFromEnv(fakeRpc().rpc, "https://rpc.example", {})).toBeNull();
  });

  it("names the cluster from env or the RPC host", () => {
    expect(clusterOf({}, "https://api.devnet.solana.com")).toBe("devnet");
    expect(clusterOf({ BRACE_COMMIT_CLUSTER: "mainnet" }, "https://devnet.helius-rpc.com")).toBe("mainnet");
    expect(clusterOf({}, "https://mainnet.helius-rpc.com/?api-key=x")).toBe("mainnet");
  });
});

describe("ensureCommitted", () => {
  it("stores the payload, sends one memo tx with the hash, and records it confirmed with its block time", async () => {
    const store = memoryStore();
    const d = await deps();
    const snap = snapshot(RELEASE - 60 * MIN);
    const r = await ensureAt(snap, store, d, RELEASE - 59 * MIN);
    expect(r.acted).toBe(true);
    const c = (await store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    expect(c).toMatchObject({ state: "confirmed", slot: 321, takenAt: snap.takenAt, lines: 1, cluster: "mainnet", lastValidBlockHeight: 100, blockTime: RELEASE - 30 * MIN });
    expect(landedBeforeRelease(c)).toBe(true);
    expect(c.explorer).toBe(`https://solscan.io/tx/${c.signature}`);
    // The memo on the wire is the hash of the stored payload.
    const payload = await store.getJSON(c.payloadKey);
    expect(await sha256Hex(canonicalJson(payload))).toBe(c.sha256);
    expect(txs(d)).toBe(1);
    const wire = Buffer.from(d.sent[0], "base64");
    expect(wire.toString("latin1")).toContain(memoFor(FED.id, c.sha256));
    // Signed by the commit key as fee payer, signature matches the record.
    const tx = getTransactionDecoder().decode(wire);
    const [[payer, sig]] = Object.entries(tx.signatures);
    expect(payer).toBe((await d.signer()).address);
    expect(getBase58Decoder().decode(sig!)).toBe(c.signature);
    // The lease is released.
    expect(await store.getJSON(KEYS.commitLock(FED.id))).toMatchObject({ token: "" });
  });

  it("is idempotent: a confirmed commitment is not sent again", async () => {
    const store = memoryStore();
    const d = await deps();
    const snap = snapshot(RELEASE - 60 * MIN);
    await ensureAt(snap, store, d, RELEASE - 59 * MIN);
    const again = await ensureAt(snap, store, d, RELEASE - 50 * MIN);
    expect(again).toMatchObject({ acted: false, reason: "committed" });
    expect(txs(d)).toBe(1);
  });

  it("overlapping runs send one transaction: the second finds the lease held", async () => {
    const store = memoryStore();
    const d = await deps();
    const snap = snapshot(RELEASE - 60 * MIN);
    d.at = RELEASE - 59 * MIN;
    const [a, b] = await Promise.all([ensureCommitted(snap, store, d, d.at), ensureCommitted(snap, store, d, d.at)]);
    expect(txs(d)).toBe(1);
    expect([a, b].filter((r) => r.acted)).toHaveLength(1);
    expect([a, b].find((r) => !r.acted)).toMatchObject({ reason: "in-flight" });
    // A lease left by a run that died stops blocking after two minutes.
    const fresh = memoryStore();
    await fresh.putJSON(KEYS.commitLock(FED.id), { at: RELEASE - 59 * MIN, token: "dead" });
    expect(await ensureAt(snap, fresh, d, RELEASE - 58 * MIN)).toMatchObject({ acted: false, reason: "in-flight" });
    expect((await ensureAt(snap, fresh, d, RELEASE - 56 * MIN)).acted).toBe(true);
  });

  it("never starts a send in the last two minutes, judged by the wall clock right before signing", async () => {
    const store = memoryStore();
    const d = await deps();
    expect(await ensureAt(snapshot(RELEASE - 60 * MIN), store, d, RELEASE - SEND_CUTOFF_MS + 1)).toMatchObject({ acted: false, reason: "after-release" });
    expect(await ensureAt(snapshot(RELEASE - 60 * MIN), store, d, RELEASE)).toMatchObject({ acted: false, reason: "after-release" });
    // A tick that started at T-5 but reaches the send at T-1 (a slow snapshot) sends nothing.
    d.at = RELEASE - 1 * MIN;
    expect(await ensureCommitted(snapshot(RELEASE - 60 * MIN), store, d, RELEASE - 5 * MIN)).toMatchObject({ acted: false, reason: "after-release" });
    expect(txs(d)).toBe(0);
  });

  it("recommits a refreshed snapshot and keeps the earlier one in history", async () => {
    const store = memoryStore();
    const d = await deps();
    await ensureAt(snapshot(RELEASE - 110 * MIN), store, d, RELEASE - 109 * MIN);
    const first = (await store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    await ensureAt(snapshot(RELEASE - 64 * MIN, 0.2), store, d, RELEASE - 63 * MIN);
    const second = (await store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    expect(second.sha256).not.toBe(first.sha256);
    expect(second.previous).toEqual([{ takenAt: first.takenAt, sha256: first.sha256, signature: first.signature, state: "confirmed" }]);
    // Both payloads stay readable by their own key.
    expect(await store.getJSON(first.payloadKey)).not.toBeNull();
  });

  it("keeps an unconfirmed send in flight until the chain passes its blockhash height, then resends", async () => {
    const store = memoryStore();
    const d = await deps("never");
    const snap = snapshot(RELEASE - 60 * MIN);
    const r1 = await ensureAt(snap, store, d, RELEASE - 60 * MIN);
    // Out of budget, not out of time: still "sent", not "expired".
    expect(r1.acted && r1.commitment.state).toBe("sent");
    expect(await ensureAt(snap, store, d, RELEASE - 55 * MIN)).toMatchObject({ acted: false, reason: "in-flight" });
    expect(txs(d)).toBe(1);
    // The chain passes height 100: the send is expired for sure, and a new one goes out.
    d.chain.height = 101;
    d.chain.land = "confirmed";
    const r3 = await ensureAt(snap, store, d, RELEASE - 50 * MIN);
    expect(r3.acted && r3.commitment.state).toBe("confirmed");
  });

  it("settles a send that landed while unobserved, instead of sending another", async () => {
    const store = memoryStore();
    const d = await deps("never");
    const snap = snapshot(RELEASE - 60 * MIN);
    await ensureAt(snap, store, d, RELEASE - 60 * MIN);
    d.chain.land = "confirmed";
    const r = await ensureAt(snap, store, d, RELEASE - 50 * MIN);
    expect(r.acted && r.commitment).toMatchObject({ state: "confirmed", blockTime: RELEASE - 30 * MIN });
    expect(txs(d)).toBe(1);
  });

  it("after the cutoff, records how the last send ended, and only a block before the release counts", async () => {
    const store = memoryStore();
    const d = await deps("never");
    await ensureAt(snapshot(RELEASE - 60 * MIN), store, d, RELEASE - 3 * MIN);
    expect((await store.getJSON<Commitment>(KEYS.commitment(FED.id)))!.state).toBe("sent");
    d.chain.land = "confirmed";
    d.chain.blockTime = RELEASE - 30_000;
    d.at = RELEASE + 5 * MIN;
    const r = await settleCommitment(FED.id, store, d);
    expect(r.acted && r.commitment).toMatchObject({ state: "confirmed", blockTime: RELEASE - 30_000 });
    expect(landedBeforeRelease(r.commitment!)).toBe(true);
    expect(txs(d)).toBe(1);
    // The same memo in a block after the release proves nothing.
    expect(landedBeforeRelease({ ...r.commitment!, blockTime: RELEASE + 10_000 })).toBe(false);
    // Without a block time, Brace's own confirmation time stands in.
    expect(landedBeforeRelease({ ...r.commitment!, blockTime: null, confirmedAt: RELEASE + 1 })).toBe(false);
  });

  it("keeps a send whose RPC answer was an error in flight, and records it when it lands", async () => {
    const store = memoryStore();
    const d = await deps("never");
    d.chain.sendErrors = true;
    const snap = snapshot(RELEASE - 60 * MIN);
    const r1 = await ensureAt(snap, store, d, RELEASE - 60 * MIN);
    expect(r1.acted && r1.commitment).toMatchObject({ state: "sent", error: expect.stringMatching(/next run checks/) });
    d.chain.land = "confirmed";
    const r2 = await ensureAt(snap, store, d, RELEASE - 55 * MIN);
    expect(r2.acted && r2.commitment.state).toBe("confirmed");
    expect(txs(d)).toBe(1);
  });

  it("asks again for a block time it could not read, when only that shows the memo beat the release", async () => {
    const store = memoryStore();
    const d = await deps("never");
    await ensureAt(snapshot(RELEASE - 60 * MIN), store, d, RELEASE - 3 * MIN);
    d.chain.land = "confirmed";
    d.chain.blockTimeFails = true;
    d.chain.blockTime = RELEASE - 40_000;
    d.at = RELEASE + 5 * MIN;
    const r1 = await settleCommitment(FED.id, store, d);
    expect(r1.acted && r1.commitment).toMatchObject({ state: "confirmed", blockTime: null });
    expect(landedBeforeRelease(r1.commitment!)).toBe(false);
    d.chain.blockTimeFails = false;
    const r2 = await settleCommitment(FED.id, store, d);
    expect(r2.acted && r2.commitment).toMatchObject({ state: "confirmed", blockTime: RELEASE - 40_000 });
    expect(landedBeforeRelease(r2.commitment!)).toBe(true);
    // Settled: nothing more to ask.
    expect(await settleCommitment(FED.id, store, d)).toMatchObject({ acted: false });
  });

  it("reports an on-chain failure with the error", async () => {
    const r = await ensureAt(snapshot(RELEASE - 60 * MIN), memoryStore(), await deps("fail"), RELEASE - 59 * MIN);
    expect(r.acted && r.commitment.state).toBe("failed");
  });
});

describe("the tick commits the snapshot it takes", () => {
  const clock = { t: 0 };
  async function at(t: number, d: TickDeps) {
    clock.t = t;
    if (d.commit) (d.commit as TestDeps).at = t;
    return tick(t, d);
  }
  async function tickDeps(commit: CommitDeps | null): Promise<TickDeps> {
    return {
      store: memoryStore(),
      now: () => clock.t,
      events: () => [FED],
      discover: async () => ({ traderAccounts: 0, authorities: [], slot: 1 }),
      fetchAccount: async (a) => ({ authority: a, slot: 1, fetchedAt: 0, positions: [], cross: null, totalEquity: 0, empty: true }),
      quote: () => null,
      fetchCandles: async () => [],
      commit,
    };
  }

  it("snapshots then commits at T-60, and does nothing more at T-55", async () => {
    const d = await deps();
    const td = await tickDeps(d);
    const a1 = await at(RELEASE - 60 * MIN, td);
    expect(a1.map((a) => a.action)).toEqual(["snapshot", "commit"]);
    expect(a1[1]).toMatchObject({ action: "commit", state: "confirmed" });
    expect(await at(RELEASE - 55 * MIN, td)).toEqual([]);
    expect(txs(d)).toBe(1);
  });

  it("leaves a send in flight, flags one that expired, resends in the window, and settles a late landing after the cutoff", async () => {
    const d = await deps("never");
    const td = await tickDeps(d);
    const a = await at(RELEASE - 60 * MIN, td);
    expect(a.map((x) => x.action)).toEqual(["snapshot", "commit"]);
    expect(a[1]).toMatchObject({ state: "sent" });
    // Its blockhash expires; the window's tick resends, and that one expires too: an error.
    d.chain.height = 101;
    const b = await at(RELEASE - 20 * MIN, td);
    expect(b.map((x) => x.action)).toEqual(["commit", "error"]);
    expect(b[0]).toMatchObject({ state: "expired" });
    // The next resend is still unconfirmed when the cutoff passes...
    d.chain.height = 50;
    expect((await at(RELEASE - 10 * MIN, td))[0]).toMatchObject({ action: "commit", state: "sent" });
    // ...and lands at T-30 s: the tick after the release records it.
    d.chain.land = "confirmed";
    d.chain.blockTime = RELEASE - 30_000;
    expect(await at(RELEASE + 5 * MIN, td)).toMatchObject([{ action: "commit", state: "confirmed" }]);
    expect(await at(RELEASE + 15 * MIN, td)).toEqual([]);
  });

  it("commits the latest snapshot even when an earlier one is confirmed", async () => {
    const d = await deps();
    const td = await tickDeps(d);
    await at(RELEASE - 110 * MIN, td);
    const older = (await td.store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    // A later snapshot is stored, but its commitment never got a record (the send crashed before writing).
    const snap = (await td.store.getJSON<EventSnapshot>(KEYS.snapshot(FED.id)))!;
    await td.store.putJSON(KEYS.snapshot(FED.id), { ...snap, takenAt: RELEASE - 62 * MIN, leadMinutes: 62 });
    const w = await at(RELEASE - 20 * MIN, td);
    expect(w).toMatchObject([{ action: "commit", state: "confirmed" }]);
    const now = (await td.store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    expect(now.takenAt).toBe(RELEASE - 62 * MIN);
    expect(now.previous.at(-1)).toMatchObject({ takenAt: older.takenAt });
  });

  it("skips commitments when no commit key is configured", async () => {
    const a = await at(RELEASE - 60 * MIN, await tickDeps(null));
    expect(a.map((x) => x.action)).toEqual(["snapshot"]);
  });
});
