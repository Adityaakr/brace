/**
 * End to end on the Postgres store: the commit pipeline freezes a snapshot,
 * hashes it and "sends" its memo on a fake chain (no network, no mainnet),
 * writes the commitment and payload to Postgres, and the public routes read
 * them back: GET /api/receipts/<event>/commitment and /committed, whose body
 * re-hashes to the committed sha256. Needs BRACE_TEST_DATABASE_URL (see
 * store-pg.test.ts); skipped without it.
 */
import { createKeyPairSignerFromPrivateKeyBytes } from "@solana/kit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as commitmentRoute } from "@/app/api/receipts/[event]/commitment/route";
import { GET as committedRoute } from "@/app/api/receipts/[event]/committed/route";
import type { RpcClient } from "@/lib/trade/server/rpc";
import type { EventDef } from "@/lib/types";
import { type Commitment, ensureCommitted, sha256Hex } from "./commit";
import type { EventSnapshot } from "./model";
import { KEYS, safeKey, setStoreForTests } from "./store";
import { connect, postgresStore } from "./store-pg";

const URL_ = process.env.BRACE_TEST_DATABASE_URL;
/** Its own schema: store-pg.test.ts recreates its schema while this file runs in parallel. */
const SCHEMA = "t_commit_pg";
const MIN = 60_000;
const RELEASE = Date.UTC(2026, 11, 9, 19, 0);
const EVENT: EventDef = {
  id: "fed-e2e-2026-12-09",
  kind: "fomc",
  title: "FOMC decision",
  short: "Fed",
  releaseAt: RELEASE,
  sourceZone: "America/New_York",
  source: { name: "Federal Reserve", url: "https://www.federalreserve.gov" },
  moves: ["crypto"],
};

function snapshot(takenAt: number): EventSnapshot {
  return {
    v: 1,
    eventId: EVENT.id,
    event: EVENT,
    takenAt,
    leadMinutes: Math.round((RELEASE - takenAt) / MIN),
    window: { start: RELEASE - 30 * MIN, end: RELEASE + 60 * MIN },
    inputs: { zeta: 1, alpha: "é" } as unknown as EventSnapshot["inputs"],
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
        withEvent: 0.12,
        quiet: 0.01,
        crossMarginLabel: null,
      },
    ],
    board: {} as EventSnapshot["board"],
    market: [],
    coverage: {} as EventSnapshot["coverage"],
    errors: [],
    perf: { runtimeMs: 1, io: { calls: 0 } as EventSnapshot["perf"]["io"], quoteMs: 1 },
  };
}

/** A chain that confirms every send at slot 321, never touching the network. */
const fakeRpc: RpcClient = {
  async call<T>(method: string): Promise<T> {
    if (method === "sendTransaction") return "sig" as T;
    if (method === "getSignatureStatuses") return { value: [{ slot: 321, err: null, confirmationStatus: "confirmed" }] } as T;
    if (method === "getBlockHeight") return 50 as T;
    if (method === "getBlockTime") return Math.floor((RELEASE - 50 * MIN) / 1000) as T;
    throw new Error(`unexpected ${method}`);
  },
  async latestBlockhash() {
    return { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 100n };
  },
  async priorityFee() {
    return 0;
  },
};

describe.skipIf(!URL_)("commitment write and read-back on Postgres", () => {
  let sql: Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    sql = await connect(URL_!, { max: 2, searchPath: SCHEMA });
    await sql`CREATE SCHEMA IF NOT EXISTS ${sql(SCHEMA)}`;
  });
  afterAll(async () => {
    setStoreForTests(null);
    await sql?.end({ timeout: 5 });
  });

  it("commits, stores, and serves the commitment and the exact committed bytes", async () => {
    const store = postgresStore({ sql, safeKey });
    await store.list(""); // migrate
    await sql`DELETE FROM brace_store WHERE key LIKE ${`events/${EVENT.id}/%`}`;
    const seed = new Uint8Array(32).map((_, i) => i + 7);
    const signer = await createKeyPairSignerFromPrivateKeyBytes(seed, true);
    const at = RELEASE - 60 * MIN;
    const r = await ensureCommitted(snapshot(at), store, { rpc: fakeRpc, signer: async () => signer, cluster: "devnet", sleep: async () => {}, timeoutMs: 30, now: () => at }, at);
    expect(r.acted).toBe(true);
    expect(r.commitment?.state).toBe("confirmed");

    // A separate pool, as another serverless instance would read it.
    const reader = await connect(URL_!, { max: 1, searchPath: SCHEMA });
    try {
      setStoreForTests(postgresStore({ sql: reader, safeKey }));
      const ctx = { params: Promise.resolve({ event: EVENT.id }) };
      const res = await commitmentRoute(new Request(`https://brace.test/api/receipts/${EVENT.id}/commitment`), ctx as never);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { commitment: Commitment; payloadUrl: string };
      expect(body.commitment).toEqual(await store.getJSON(KEYS.commitment(EVENT.id)));
      expect(body.commitment.signer).toBe(signer.address);

      const raw = await committedRoute(new Request(`https://brace.test${body.payloadUrl}`), ctx as never);
      expect(raw.status).toBe(200);
      const text = await raw.text();
      expect(await sha256Hex(text)).toBe(body.commitment.sha256);
      expect(body.commitment.memo).toContain(body.commitment.sha256);
    } finally {
      await reader.end({ timeout: 5 });
    }
  });
});
