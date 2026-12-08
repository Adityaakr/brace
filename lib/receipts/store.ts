/**
 * Durable storage for snapshots, receipts and the calibration tally.
 *
 * Production uses Postgres on Railway (store-pg.ts, `BRACE_STORE=postgres` with
 * `DATABASE_URL`); Vercel Blob (private access) remains a supported backend.
 * Each record is one small JSON document at a fixed key, written whole, and
 * reads are strongly consistent with writes. Nothing is read-modify-written
 * concurrently: a snapshot and a receipt are each written by one cron step,
 * and the calibration tally is recomputed from all receipts every time, so a
 * retried or duplicated cron run converges to the same state.
 *
 * Local dev with neither falls back to files under `.data/`; tests use the
 * in-memory store.
 */
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { postgresStore } from "./store-pg";

export interface Store {
  readonly kind: "postgres" | "blob" | "fs" | "memory";
  getJSON<T>(key: string): Promise<T | null>;
  putJSON(key: string, value: unknown): Promise<void>;
  /** Keys under a prefix, sorted. */
  list(prefix: string): Promise<string[]>;
}

export const KEYS = {
  snapshot: (eventId: string) => `events/${eventId}/snapshot.json`,
  receipt: (eventId: string) => `events/${eventId}/receipt.json`,
  /** The Solana commitment of the event's frozen quotes (lib/receipts/commit.ts). */
  commitment: (eventId: string) => `events/${eventId}/commitment.json`,
  /** Lease so overlapping ticks send one commitment (lib/receipts/commit.ts). */
  commitLock: (eventId: string) => `events/${eventId}/commit-lock.json`,
  calibration: () => "calibration.json",
  runLog: (eventId: string, kind: string, at: number) => `runs/${eventId}/${kind}-${at}.json`,
};

export const safeKey = (key: string) => {
  if (!/^[a-z0-9][a-z0-9/_.-]*$/i.test(key) || key.includes("..")) throw new Error(`invalid store key: ${key}`);
  return key;
};

export function memoryStore(): Store {
  const m = new Map<string, string>();
  return {
    kind: "memory",
    async getJSON<T>(key: string) {
      const v = m.get(safeKey(key));
      return v === undefined ? null : (JSON.parse(v) as T);
    },
    async putJSON(key, value) {
      m.set(safeKey(key), JSON.stringify(value));
    },
    async list(prefix) {
      return [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
    },
  };
}

// Dev-only store. The turbopackIgnore hints keep the bundler from tracing the
// whole project into the serverless function because of the dynamic paths.
export function fsStore(root = path.join(/*turbopackIgnore: true*/ process.cwd(), ".data")): Store {
  const file = (key: string) => path.join(/*turbopackIgnore: true*/ root, safeKey(key));
  return {
    kind: "fs",
    async getJSON<T>(key: string) {
      try {
        return JSON.parse(await readFile(/*turbopackIgnore: true*/ file(key), "utf8")) as T;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
    async putJSON(key, value) {
      const f = file(key);
      await mkdir(/*turbopackIgnore: true*/ path.dirname(f), { recursive: true });
      // Write-then-rename so a crashed write never leaves half a document.
      const tmp = `${f}.${process.pid}.tmp`;
      await writeFile(/*turbopackIgnore: true*/ tmp, JSON.stringify(value));
      await rename(/*turbopackIgnore: true*/ tmp, f);
    },
    async list(prefix) {
      const out: string[] = [];
      async function walk(dir: string) {
        let entries;
        try {
          entries = await readdir(/*turbopackIgnore: true*/ dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries) {
          const p = path.join(/*turbopackIgnore: true*/ dir, e.name);
          if (e.isDirectory()) await walk(p);
          else if (!e.name.endsWith(".tmp")) out.push(path.relative(/*turbopackIgnore: true*/ root, p).split(path.sep).join("/"));
        }
      }
      await walk(root);
      return out.filter((k) => k.startsWith(prefix)).sort();
    },
  };
}

export function blobStore(token?: string): Store {
  // Imported lazily so the fs/memory paths (dev, tests) never load the SDK.
  const sdk = () => import("@vercel/blob");
  const prefix = (process.env.BRACE_BLOB_PREFIX ?? "brace").replace(/\/+$/, "");
  const full = (key: string) => `${prefix}/${safeKey(key)}`;
  return {
    kind: "blob",
    async getJSON<T>(key: string) {
      const { get } = await sdk();
      const res = await get(full(key), { access: "private", useCache: false, token });
      if (!res || res.statusCode !== 200) return null;
      return (await new Response(res.stream).json()) as T;
    },
    async putJSON(key, value) {
      const { put } = await sdk();
      await put(full(key), JSON.stringify(value), {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: "application/json",
        cacheControlMaxAge: 60,
        token,
      });
    },
    async list(p) {
      const { list } = await sdk();
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const res = await list({ prefix: `${prefix}/${p}`, cursor, limit: 1000, token });
        for (const b of res.blobs) keys.push(b.pathname.slice(prefix.length + 1));
        cursor = res.hasMore ? res.cursor : undefined;
      } while (cursor);
      return keys.sort();
    },
  };
}

let cached: Store | null = null;

export type StoreBackend = "postgres" | "blob" | "fs" | "missing";

/**
 * Which backend this environment selects. `BRACE_STORE` picks one outright;
 * without it a database URL wins over a Blob token (so a stale Blob token left
 * on a deployment does not shadow the database), then Blob, then local files.
 * A deployed function has no durable disk, so there it is "missing" instead.
 */
export function storeBackend(env: Record<string, string | undefined> = process.env): StoreBackend {
  const pick = env.BRACE_STORE?.trim().toLowerCase();
  const url = databaseUrl(env);
  if (pick === "postgres") return url ? "postgres" : "missing";
  if (pick === "blob") return env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID ? "blob" : "missing";
  if (pick === "fs") return env.VERCEL ? "missing" : "fs";
  if (url) return "postgres";
  if (env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID) return "blob";
  return env.VERCEL ? "missing" : "fs";
}

const databaseUrl = (env: Record<string, string | undefined>) => env.BRACE_DATABASE_URL?.trim() || env.DATABASE_URL?.trim() || "";

/** The store for this deployment (see storeBackend). */
export function getStore(): Store {
  if (cached) return cached;
  const backend = storeBackend();
  if (backend === "postgres") cached = postgresStore({ url: databaseUrl(process.env), safeKey });
  else if (backend === "blob") cached = blobStore();
  else if (backend === "fs") cached = fsStore();
  // Refuse to pretend we stored anything: callers surface this as a configuration error.
  else throw new Error("Brace storage is not configured: set BRACE_STORE=postgres and DATABASE_URL for this deployment.");
  return cached;
}

/** Test hook. */
export function setStoreForTests(s: Store | null) {
  cached = s;
}
