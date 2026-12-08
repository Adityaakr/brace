/**
 * The Postgres store against a real Postgres. Runs when BRACE_TEST_DATABASE_URL
 * names a database it may wipe (CI starts one; locally e.g.
 * `BRACE_TEST_DATABASE_URL=postgres://brace@localhost:54329/brace_test pnpm test`).
 * The pure helpers are tested either way.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connect, migrate, MIGRATIONS, postgresStore, prefixRange } from "./store-pg";
import { KEYS, memoryStore, safeKey, storeBackend, type Store } from "./store";

/** The write-then-verify lease commit.ts and venue.ts use: write a token, settle, read it back. */
async function takeLease(store: Store, eventId: string): Promise<boolean> {
  const key = KEYS.commitLock(eventId);
  const token = Math.random().toString(36).slice(2);
  await store.putJSON(key, { at: Date.now(), token });
  await new Promise((r) => setTimeout(r, 50));
  return (await store.getJSON<{ token?: string }>(key))?.token === token;
}

describe("prefixRange", () => {
  it("bounds exactly the keys that start with the prefix", () => {
    expect(prefixRange("events/")).toEqual({ lower: "events/", upper: "events0" });
    expect(prefixRange("")).toEqual({ lower: "", upper: null });
    const keys = ["events", "events/a", "events/z/x", "events0", "eventsx", "alerts/a"];
    const { lower, upper } = prefixRange("events/");
    expect(keys.filter((k) => k >= lower && k < upper!)).toEqual(keys.filter((k) => k.startsWith("events/")));
  });
});

describe("storeBackend", () => {
  it("prefers the database, then Blob, then files; refuses a disk on Vercel", () => {
    expect(storeBackend({ DATABASE_URL: "postgres://x", BLOB_READ_WRITE_TOKEN: "b", VERCEL: "1" })).toBe("postgres");
    expect(storeBackend({ BLOB_READ_WRITE_TOKEN: "b", VERCEL: "1" })).toBe("blob");
    expect(storeBackend({ VERCEL: "1" })).toBe("missing");
    expect(storeBackend({})).toBe("fs");
    expect(storeBackend({ BRACE_STORE: "postgres", VERCEL: "1" })).toBe("missing");
    expect(storeBackend({ BRACE_STORE: "blob", DATABASE_URL: "postgres://x", BLOB_READ_WRITE_TOKEN: "b" })).toBe("blob");
    expect(storeBackend({ BRACE_STORE: "fs", DATABASE_URL: "postgres://x" })).toBe("fs");
    expect(storeBackend({ BRACE_DATABASE_URL: "postgres://y", VERCEL: "1" })).toBe("postgres");
  });
});

const URL_ = process.env.BRACE_TEST_DATABASE_URL;
/** Each test file works in its own schema, so files running in parallel never share tables. */
const SCHEMA = "t_store_pg";

describe.skipIf(!URL_)("postgresStore (live Postgres)", () => {
  let sql: Awaited<ReturnType<typeof connect>>;
  let store: Store;

  beforeAll(async () => {
    sql = await connect(URL_!, { max: 4, searchPath: SCHEMA });
    await sql`DROP SCHEMA IF EXISTS ${sql(SCHEMA)} CASCADE`;
    await sql`CREATE SCHEMA ${sql(SCHEMA)}`;
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    store = postgresStore({ sql, safeKey });
    await store.list(""); // migrates on first use
    await sql`TRUNCATE brace_store`;
  });

  it("migrates once, even when cold starts race", async () => {
    const runs = await Promise.all([migrate(sql), migrate(sql), migrate(sql)]);
    expect(runs.flat()).toEqual([]);
    const rows = await sql<{ id: number }[]>`SELECT id FROM brace_store_migrations ORDER BY id`;
    expect(rows.map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
  });

  it("round-trips a document byte for byte, and overwrites it whole", async () => {
    const doc = { z: 1, a: [1.5, null, "x"], nested: { b: true, a: "é" }, big: 1234567890123 };
    await store.putJSON(KEYS.commitment("fomc-2026-12-09"), doc);
    expect(await store.getJSON(KEYS.commitment("fomc-2026-12-09"))).toEqual(doc);
    // Key order survives (text, not jsonb): a committed payload is hashed as stored.
    const [row] = await sql<{ value: string }[]>`SELECT value FROM brace_store WHERE key = ${KEYS.commitment("fomc-2026-12-09")}`;
    expect(row!.value).toBe(JSON.stringify(doc));
    await store.putJSON(KEYS.commitment("fomc-2026-12-09"), { replaced: 1 });
    expect(await store.getJSON(KEYS.commitment("fomc-2026-12-09"))).toEqual({ replaced: 1 });
  });

  it("returns null for a missing key and rejects unsafe keys", async () => {
    expect(await store.getJSON("events/none/receipt.json")).toBeNull();
    await expect(store.getJSON("../etc/passwd")).rejects.toThrow(/invalid store key/);
    await expect(store.putJSON("a b", 1)).rejects.toThrow(/invalid store key/);
  });

  it("lists by prefix, sorted like the memory store, without matching _ or % as wildcards", async () => {
    const keys = ["events/b/receipt.json", "events/a/snapshot.json", "events/a/receipt.json", "events0.json", "eventsX.json", "alerts/subs/1.json", "a_b/1.json", "axb/1.json", "calibration.json"];
    const mem = memoryStore();
    for (const k of keys) {
      await store.putJSON(k, { k });
      await mem.putJSON(k, { k });
    }
    for (const p of ["events/", "events/a/", "events", "a_b/", "", "calibration.json", "nope/"]) {
      expect(await store.list(p)).toEqual(await mem.list(p));
    }
    expect(await store.list("a_b/")).toEqual(["a_b/1.json"]);
  });

  it("reads its own writes across separate pools (another instance)", async () => {
    const other = await connect(URL_!, { max: 1, searchPath: SCHEMA });
    try {
      const b = postgresStore({ sql: other, safeKey });
      await store.putJSON("runs/x/tick-1.json", { n: 1 });
      expect(await b.getJSON("runs/x/tick-1.json")).toEqual({ n: 1 });
      await b.putJSON("runs/x/tick-1.json", { n: 2 });
      expect(await store.getJSON("runs/x/tick-1.json")).toEqual({ n: 2 });
      expect(await b.list("runs/x/")).toEqual(["runs/x/tick-1.json"]);
    } finally {
      await other.end({ timeout: 5 });
    }
  });

  it("keeps the commit lease's put-then-read-back check working: one of two racers wins", async () => {
    const results = await Promise.all([takeLease(store, "evt"), takeLease(store, "evt")]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("serves a prefix list from the primary-key index", async () => {
    await sql`INSERT INTO brace_store (key, value) SELECT 'bulk/' || lpad(i::text, 6, '0') || '.json', '{}' FROM generate_series(1, 5000) i`;
    await sql`ANALYZE brace_store`;
    const plan = await sql.unsafe(`EXPLAIN SELECT key FROM brace_store WHERE key >= 'events/' AND key < 'events0' ORDER BY key`);
    expect(plan.map((r) => Object.values(r)[0]).join("\n")).toMatch(/Index (Only )?Scan using brace_store_pkey/);
  });

  it("retries the connection after a failed first use instead of caching the failure", async () => {
    const bad = postgresStore({ url: "postgres://nobody@localhost:1/none", safeKey });
    await expect(bad.getJSON("calibration.json")).rejects.toThrow();
    await expect(bad.getJSON("calibration.json")).rejects.toThrow();
  });
});
