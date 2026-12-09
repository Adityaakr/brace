/**
 * Day counters (table brace_counters): API calls and errors by route, Brace
 * AI questions, alerts created and fired, relay outcomes. Counting is a Map
 * update in memory; each instance adds its counts to Postgres in one
 * multi-row upsert (`n = n + EXCLUDED.n`, so instances never overwrite each
 * other), at most every 10 seconds, after the response (next/server `after`).
 * No database: counts stay in memory and are dropped.
 */
import { after } from "next/server";
import { statsDb, type Sql } from "./db";

const FLUSH_MS = 10_000;
/** Distinct (day, name, key) an instance holds between flushes; past it, counts go to an overflow key. */
const MAX_KEYS = 2_000;

interface Cell {
  day: string;
  name: string;
  key: string;
  n: number;
  ms: number;
}

let pending = new Map<string, Cell>();
let flushedAt = 0;
let trailing = false;
let dbOverride: Sql | null | undefined;
let auto = true;

const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Add `n` to a counter (and `ms` of latency, for averages). */
export function count(name: string, key: string, n = 1, ms = 0, now = Date.now()): void {
  const day = dayOf(now);
  let id = `${day}|${name}|${key}`;
  let cell = pending.get(id);
  if (!cell) {
    if (pending.size >= MAX_KEYS) {
      id = `${day}|${name}|(overflow)`;
      cell = pending.get(id);
    }
    if (!cell) {
      cell = { day, name: name.slice(0, 40), key: (pending.size >= MAX_KEYS ? "(overflow)" : key).slice(0, 120), n: 0, ms: 0 };
      pending.set(id, cell);
    }
  }
  cell.n += n;
  cell.ms += Math.max(0, Math.round(ms));
  if (auto) schedule(now);
}

function defer(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void task();
  }
}

function schedule(now: number): void {
  const wait = flushedAt + FLUSH_MS - now;
  if (wait <= 0) {
    flushedAt = now;
    defer(async () => {
      await flushCounters();
    });
    return;
  }
  if (trailing) return;
  trailing = true;
  defer(async () => {
    await new Promise<void>((r) => {
      const t = setTimeout(r, wait);
      (t as { unref?: () => void }).unref?.();
    });
    trailing = false;
    flushedAt = Date.now();
    await flushCounters();
  });
}

/** Write every pending count in one statement. On failure the counts are put back for the next flush. */
export async function flushCounters(): Promise<number> {
  if (!pending.size) return 0;
  const batch = [...pending.values()];
  pending = new Map();
  let sql: Sql | null;
  try {
    sql = dbOverride !== undefined ? dbOverride : await statsDb();
  } catch (err) {
    restore(batch);
    console.error("[stats] counters: no database", err instanceof Error ? err.message : err);
    return 0;
  }
  if (!sql) return 0;
  try {
    await sql`INSERT INTO brace_counters ${sql(batch, "day", "name", "key", "n", "ms")}
      ON CONFLICT (day, name, key) DO UPDATE SET n = brace_counters.n + EXCLUDED.n, ms = brace_counters.ms + EXCLUDED.ms`;
    return batch.length;
  } catch (err) {
    restore(batch);
    console.error("[stats] could not write counters", err instanceof Error ? err.message : err);
    return 0;
  }
}

function restore(batch: Cell[]): void {
  for (const c of batch) {
    const id = `${c.day}|${c.name}|${c.key}`;
    const cur = pending.get(id);
    if (cur) {
      cur.n += c.n;
      cur.ms += c.ms;
    } else if (pending.size < MAX_KEYS) pending.set(id, c);
  }
}

/**
 * Count calls, latency and error statuses of a route handler: `api` by
 * route, and `api_error` by "route status" for 4xx and 5xx (a thrown error
 * counts as 500 and is re-thrown). The handler's signature is kept, so Next's
 * route type checks still apply.
 */
export function instrument<A extends unknown[], R extends Response>(route: string, handler: (...args: A) => Promise<R> | R): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const t0 = performance.now();
    try {
      const res = await handler(...args);
      const ms = performance.now() - t0;
      count("api", route, 1, ms);
      if (res.status >= 400) count("api_error", `${route} ${res.status}`);
      return res;
    } catch (err) {
      count("api", route, 1, performance.now() - t0);
      count("api_error", `${route} 500`);
      throw err;
    }
  };
}

/** Test hooks. */
export function pendingCounters(): Cell[] {
  return [...pending.values()];
}
export function resetCountersForTests(db?: Sql | null, autoFlush = false): void {
  auto = autoFlush;
  pending = new Map();
  flushedAt = 0;
  trailing = false;
  dbOverride = db;
}
