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
  memoFor,
  parseCommitSecret,
  parseMemo,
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

/** A Solana RPC that never touches the network: records sends, lands them (or not) on demand. */
function fakeRpc(land: "confirmed" | "never" | "fail" = "confirmed") {
  const sent: string[] = [];
  const rpc: RpcClient = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      if (method === "sendTransaction") {
        sent.push(params[0] as string);
        return "sig" as T;
      }
      if (method === "getSignatureStatuses") {
        if (!sent.length || land === "never") return { value: [null] } as T;
        return { value: [land === "fail" ? { slot: 7, err: { InstructionError: [0, "Custom"] }, confirmationStatus: "processed" } : { slot: 321, err: null, confirmationStatus: "confirmed" }] } as T;
      }
      if (method === "getBlockHeight") return 50 as T;
      throw new Error(`unexpected ${method}`);
    },
    async latestBlockhash() {
      return { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 100n };
    },
    async priorityFee() {
      return 0;
    },
  };
  return { rpc, sent };
}

async function deps(land: "confirmed" | "never" | "fail" = "confirmed"): Promise<CommitDeps & { sent: string[] }> {
  const { rpc, sent } = fakeRpc(land);
  const { signer } = await testSigner();
  return { rpc, sent, signer: async () => signer, cluster: "mainnet", priorityMicroLamports: 10_000, sleep: async () => {}, timeoutMs: 30 };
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
  it("stores the payload, sends one memo tx with the hash, and records it confirmed", async () => {
    const store = memoryStore();
    const d = await deps();
    const snap = snapshot(RELEASE - 60 * MIN);
    const r = await ensureCommitted(snap, store, d, RELEASE - 59 * MIN);
    expect(r.acted).toBe(true);
    const c = (await store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    expect(c).toMatchObject({ state: "confirmed", slot: 321, takenAt: snap.takenAt, lines: 1, cluster: "mainnet" });
    expect(c.explorer).toBe(`https://solscan.io/tx/${c.signature}`);
    // The memo on the wire is the hash of the stored payload.
    const payload = await store.getJSON(c.payloadKey);
    expect(await sha256Hex(canonicalJson(payload))).toBe(c.sha256);
    expect(d.sent).toHaveLength(1);
    const wire = Buffer.from(d.sent[0], "base64");
    expect(wire.toString("latin1")).toContain(memoFor(FED.id, c.sha256));
    // Signed by the commit key as fee payer, signature matches the record.
    const tx = getTransactionDecoder().decode(wire);
    const [[payer, sig]] = Object.entries(tx.signatures);
    expect(payer).toBe((await d.signer()).address);
    expect(getBase58Decoder().decode(sig!)).toBe(c.signature);
  });

  it("is idempotent: a confirmed commitment is not sent again", async () => {
    const store = memoryStore();
    const d = await deps();
    const snap = snapshot(RELEASE - 60 * MIN);
    await ensureCommitted(snap, store, d, RELEASE - 59 * MIN);
    const again = await ensureCommitted(snap, store, d, RELEASE - 50 * MIN);
    expect(again).toMatchObject({ acted: false, reason: "committed" });
    expect(d.sent).toHaveLength(1);
  });

  it("never commits at or after the release", async () => {
    const store = memoryStore();
    const d = await deps();
    expect(await ensureCommitted(snapshot(RELEASE - 60 * MIN), store, d, RELEASE)).toMatchObject({ acted: false, reason: "after-release" });
    expect(d.sent).toHaveLength(0);
  });

  it("recommits a refreshed snapshot and keeps the earlier one in history", async () => {
    const store = memoryStore();
    const d = await deps();
    await ensureCommitted(snapshot(RELEASE - 110 * MIN), store, d, RELEASE - 109 * MIN);
    const first = (await store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    await ensureCommitted(snapshot(RELEASE - 64 * MIN, 0.2), store, d, RELEASE - 63 * MIN);
    const second = (await store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    expect(second.sha256).not.toBe(first.sha256);
    expect(second.previous).toEqual([{ takenAt: first.takenAt, sha256: first.sha256, signature: first.signature, state: "confirmed" }]);
    // Both payloads stay readable by their own key.
    expect(await store.getJSON(first.payloadKey)).not.toBeNull();
  });

  it("records an expired send, leaves a fresh one to its run, then resends once it is stale", async () => {
    const store = memoryStore();
    const never = await deps("never");
    const snap = snapshot(RELEASE - 60 * MIN);
    const r1 = await ensureCommitted(snap, store, never, RELEASE - 60 * MIN);
    expect(r1.acted && r1.commitment.state).toBe("expired");
    // Simulate a run that crashed mid-send: a "sent" record 30 s old is left alone...
    const c = (await store.getJSON<Commitment>(KEYS.commitment(FED.id)))!;
    await store.putJSON(KEYS.commitment(FED.id), { ...c, state: "sent", sentAt: RELEASE - 60 * MIN });
    expect(await ensureCommitted(snap, store, never, RELEASE - 60 * MIN + 30_000)).toMatchObject({ acted: false, reason: "in-flight" });
    // ...and resent once it is older than the in-flight budget.
    const ok = await deps();
    const r3 = await ensureCommitted(snap, store, ok, RELEASE - 57 * MIN);
    expect(r3.acted && r3.commitment.state).toBe("confirmed");
  });

  it("reports an on-chain failure with the error", async () => {
    const r = await ensureCommitted(snapshot(RELEASE - 60 * MIN), memoryStore(), await deps("fail"), RELEASE - 59 * MIN);
    expect(r.acted && r.commitment.state).toBe("failed");
  });
});

describe("the tick commits the snapshot it takes", () => {
  const clock = { t: 0 };
  async function at(t: number, d: TickDeps) {
    clock.t = t;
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

  it("snapshots then commits at T-60, does nothing more at T-55, and retries in the window until the release", async () => {
    const d = await deps();
    const td = await tickDeps(d);
    const a1 = await at(RELEASE - 60 * MIN, td);
    expect(a1.map((a) => a.action)).toEqual(["snapshot", "commit"]);
    expect(a1[1]).toMatchObject({ action: "commit", state: "confirmed" });
    expect(await at(RELEASE - 55 * MIN, td)).toEqual([]);
    expect(d.sent).toHaveLength(1);
  });

  it("flags a commit that did not land as an error, so the cron run fails loudly", async () => {
    const td = await tickDeps(await deps("never"));
    const a = await at(RELEASE - 60 * MIN, td);
    expect(a.map((x) => x.action)).toEqual(["snapshot", "commit", "error"]);
    expect(a[2]).toMatchObject({ step: "commit" });
    // The window retries it (the snapshot is read again only because it is not confirmed).
    td.commit = await deps();
    const b = await at(RELEASE - 20 * MIN, td);
    expect(b).toMatchObject([{ action: "commit", state: "confirmed" }]);
  });

  it("skips commitments when no commit key is configured", async () => {
    const a = await at(RELEASE - 60 * MIN, await tickDeps(null));
    expect(a.map((x) => x.action)).toEqual(["snapshot"]);
  });
});
