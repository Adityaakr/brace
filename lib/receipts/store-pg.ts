/**
 * The Postgres backend of the Brace store (production: a Railway Postgres,
 * project "brace-storage"). It keeps the Blob store's model exactly: one JSON
 * document per key, written whole, read back strongly (a read after a write
 * on any instance sees it), listed by key prefix in sorted order.
 *
 * Documents are kept as text, not jsonb: jsonb reorders keys and drops
 * duplicates, and a committed payload must read back byte for byte as it was
 * hashed (lib/receipts/commit.ts).
 *
 * Keys use the "C" collation, so the primary-key btree serves prefix lists as
 * a key range and sorts them in the same byte order as JS `sort()`.
 *
 * Pooling: a deployed function is reused across requests (Fluid Compute), and
 * Next keeps one module copy per layer, so each instance may hold two small
 * pools. `max` stays at 3 and idle connections close after 20 s, which keeps a
 * busy day well under Railway Postgres's 100-connection default.
 */
import type postgres from "postgres";
import type { Store } from "./store";

type Sql = postgres.Sql;

/** Ordered schema changes; each runs once, inside one transaction, under an advisory lock. */
export const MIGRATIONS: ReadonlyArray<{ id: number; name: string; sql: string }> = [
  {
    id: 1,
    name: "brace_store",
    sql: `CREATE TABLE IF NOT EXISTS brace_store (
  key text COLLATE "C" PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    // Every transaction Brace built and saw confirmed on chain (lib/stats/trades.ts).
    // One row per signature: the relay and a wallet's own report dedupe on it.
    id: 2,
    name: "brace_trades",
    sql: `CREATE TABLE IF NOT EXISTS brace_trades (
  signature text COLLATE "C" PRIMARY KEY,
  at timestamptz NOT NULL,
  wallet text NOT NULL,
  venue text NOT NULL,
  kind text NOT NULL,
  market text,
  side text,
  size double precision,
  price double precision,
  notional_usd double precision NOT NULL DEFAULT 0,
  order_type text,
  reduce_only boolean NOT NULL DEFAULT false,
  play text,
  builder text,
  builder_fee_bps integer NOT NULL DEFAULT 0,
  source text NOT NULL,
  status text NOT NULL,
  bound text,
  slot bigint,
  filled_size double precision,
  filled_notional_usd double precision,
  fees_usd double precision,
  fill_checked_at timestamptz,
  fill_attempts integer NOT NULL DEFAULT 0,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS brace_trades_at ON brace_trades (at);
CREATE INDEX IF NOT EXISTS brace_trades_wallet ON brace_trades (wallet, at);
CREATE INDEX IF NOT EXISTS brace_trades_rejected ON brace_trades (recorded_at) WHERE status = 'rejected';
CREATE INDEX IF NOT EXISTS brace_trades_todo ON brace_trades (fill_checked_at NULLS FIRST)
  WHERE status = 'pending' OR (status = 'confirmed' AND filled_notional_usd IS NULL AND venue = 'phoenix' AND kind IN ('order', 'tpsl'))`,
  },
  {
    // First-party product events (lib/stats/events.ts): page views and funnel
    // steps, batched from the browser and the server. No IPs; visitor ids are
    // keyed digests of a random browser id; wallets only once connected.
    id: 3,
    name: "brace_events",
    sql: `CREATE TABLE IF NOT EXISTS brace_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL,
  name text NOT NULL,
  visitor text,
  session text,
  wallet text,
  path text,
  ref text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  device text,
  country text,
  props text
);
CREATE INDEX IF NOT EXISTS brace_events_at ON brace_events (at);
CREATE INDEX IF NOT EXISTS brace_events_name_at ON brace_events (name, at);
CREATE INDEX IF NOT EXISTS brace_events_wallet ON brace_events (wallet, at) WHERE wallet IS NOT NULL`,
  },
  {
    // Counters by UTC day (lib/stats/counters.ts): API calls and errors by
    // route, Brace AI questions, alerts. Each instance adds its own batch.
    id: 4,
    name: "brace_counters",
    sql: `CREATE TABLE IF NOT EXISTS brace_counters (
  day date NOT NULL,
  name text COLLATE "C" NOT NULL,
  key text COLLATE "C" NOT NULL,
  n bigint NOT NULL DEFAULT 0,
  ms bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, name, key)
)`,
  },
];

/** Arbitrary constant for pg_advisory_xact_lock so concurrent cold starts migrate once. */
const MIGRATION_LOCK = 0x62726163; // "brac"

export async function migrate(sql: Sql): Promise<number[]> {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`;
    await tx`CREATE TABLE IF NOT EXISTS brace_store_migrations (
      id integer PRIMARY KEY,
      name text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;
    const done = new Set((await tx<{ id: number }[]>`SELECT id FROM brace_store_migrations`).map((r) => r.id));
    const applied: number[] = [];
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await tx.unsafe(m.sql);
      await tx`INSERT INTO brace_store_migrations (id, name) VALUES (${m.id}, ${m.name})`;
      applied.push(m.id);
    }
    return applied;
  });
}

/**
 * The key range holding every key that starts with `prefix`: [prefix, upper).
 * A plain range (not LIKE) so the primary-key btree serves it even under a
 * prepared statement's generic plan. Keys are ASCII (safeKey), so bumping the
 * last character gives the first string past the prefix in "C" order.
 */
export function prefixRange(prefix: string): { lower: string; upper: string | null } {
  if (!prefix) return { lower: "", upper: null };
  const last = prefix.charCodeAt(prefix.length - 1);
  return { lower: prefix, upper: prefix.slice(0, -1) + String.fromCharCode(last + 1) };
}

function isLocal(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host);
  } catch {
    return false;
  }
}

/** A small pool for one database URL. TLS is required off this machine (Railway's proxy serves a self-signed cert). */
export async function connect(url: string, opts: { max?: number; searchPath?: string } = {}): Promise<Sql> {
  const { default: pg } = await import("postgres");
  const hasMode = /[?&]sslmode=/.test(url);
  return pg(url, {
    max: opts.max ?? 3,
    idle_timeout: 20,
    max_lifetime: 30 * 60,
    connect_timeout: 10,
    onnotice: () => {},
    ...(opts.searchPath ? { connection: { search_path: opts.searchPath } } : {}),
    ...(hasMode ? {} : { ssl: isLocal(url) ? false : "require" }),
  });
}

const pools = new Map<string, Promise<Sql>>();

/**
 * One migrated pool per database URL in this module copy, shared by the store
 * and the stats tables (lib/stats/db.ts), so an instance never opens a second
 * pool to the same database. A failed connect or migration is forgotten, and
 * the next call tries again.
 */
export function sharedPool(url: string): Promise<Sql> {
  let p = pools.get(url);
  if (!p) {
    p = (async () => {
      const sql = await connect(url);
      await migrate(sql);
      return sql;
    })();
    pools.set(url, p);
    p.catch(() => pools.delete(url));
  }
  return p;
}

/**
 * The Store over a Postgres connection. `safeKey` is the shared key check from
 * store.ts; `sql` defaults to the shared pool on `url`, created on first use.
 */
export function postgresStore(opts: { url?: string; sql?: Sql; safeKey: (k: string) => string }): Store {
  const { safeKey } = opts;
  let ready: Promise<Sql> | null = null;
  const db = () => {
    ready ??= (async () => {
      if (!opts.sql) return sharedPool(opts.url ?? "");
      await migrate(opts.sql);
      return opts.sql;
    })().catch((err) => {
      // Let the next call retry a failed connect or migration instead of caching the failure.
      ready = null;
      throw err;
    });
    return ready;
  };
  return {
    kind: "postgres",
    async getJSON<T>(key: string) {
      const k = safeKey(key);
      const sql = await db();
      const rows = await sql<{ value: string }[]>`SELECT value FROM brace_store WHERE key = ${k}`;
      return rows.length ? (JSON.parse(rows[0]!.value) as T) : null;
    },
    async putJSON(key, value) {
      const k = safeKey(key);
      const text = JSON.stringify(value);
      if (text === undefined) throw new Error(`cannot store undefined at ${k}`);
      const sql = await db();
      await sql`INSERT INTO brace_store (key, value, updated_at) VALUES (${k}, ${text}, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    },
    async list(prefix) {
      const sql = await db();
      const { lower, upper } = prefixRange(prefix);
      const rows =
        upper === null
          ? await sql<{ key: string }[]>`SELECT key FROM brace_store WHERE key >= ${lower} ORDER BY key`
          : await sql<{ key: string }[]>`SELECT key FROM brace_store WHERE key >= ${lower} AND key < ${upper} ORDER BY key`;
      return rows.map((r) => r.key);
    },
  };
}
