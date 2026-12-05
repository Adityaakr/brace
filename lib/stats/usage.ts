/**
 * Usage counters: wallets viewed (hashed), liq-odds quotes served, Phoenix
 * orders relayed and World hedges landed (each counted once per signature).
 *
 * No store Brace uses offers an atomic increment (production is Vercel Blob),
 * so each server instance counts in memory and writes its own day shard,
 * `usage/<YYYY-MM-DD>/<instance>.json`, whole: no two writers ever share a
 * key, so no write is lost to a race. A shard is written after the response
 * (next/server `after`): at once for a signature or when the last write is
 * over ten seconds old, otherwise once those ten seconds are up, still inside
 * the request's `after`, so an instance that goes quiet has written all it
 * counted. Readers sum the shards of the last seven days.
 *
 * Wallets and signatures are kept only as 16-hex HMAC-SHA256 digests keyed by
 * USAGE_SALT (a fixed default when unset): enough to count distinct ones, not
 * to list who looked.
 */
import { createHmac, randomUUID } from "node:crypto";
import { after } from "next/server";
import { getStore, type Store } from "@/lib/receipts/store";

export const USAGE_PREFIX = "usage";
export const USAGE_DAYS = 7;
const FLUSH_MS = 10_000;
/** Distinct wallets or signatures one shard keeps (a day per instance). */
const MAX_SET = 20_000;
const DAY_MS = 86_400_000;
const WEEK_TTL_MS = 60_000;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

export type SignatureKind = "phoenix" | "world";

/** One instance's counts for one UTC day, as stored. */
export interface UsageShard {
  v: 1;
  day: string;
  instance: string;
  updatedAt: number;
  walletViews: number;
  quotes: number;
  /** Hashed wallet addresses viewed. */
  wallets: string[];
  /** Hashed signatures of Phoenix orders relayed through /api/trade/send. */
  phoenix: string[];
  /** Hashed signatures of World hedges landed through /api/world/submit. */
  world: string[];
}

export interface UsageCounts {
  /** Distinct wallets viewed. */
  wallets: number;
  walletViews: number;
  quotes: number;
  phoenixOrders: number;
  worldHedges: number;
}

export interface UsageWeek extends UsageCounts {
  v: 1;
  /** First and last day counted (UTC, inclusive). */
  from: string;
  to: string;
  days: number;
  byDay: (UsageCounts & { day: string })[];
  /** Shards read: one per server instance per day. */
  shards: number;
  asOf: string;
}

interface Live {
  day: string;
  walletViews: number;
  quotes: number;
  wallets: Set<string>;
  phoenix: Set<string>;
  world: Set<string>;
  dirty: boolean;
  flushedAt: number;
  /** A trailing write is already waiting for the window to end. */
  trailing: boolean;
}

let instance: string | null = null;
let live: Live | null = null;
let storeOverride: Store | null = null;
let weekMemo: { at: number; p: Promise<UsageWeek> } | null = null;

const store = () => storeOverride ?? getStore();
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const keyOf = (day: string, id: string) => `${USAGE_PREFIX}/${day}/${id}.json`;

/** A short keyed digest: counts distinct values without storing them. */
export function usageHash(kind: string, value: string): string {
  return createHmac("sha256", process.env.USAGE_SALT || "brace-usage-v1")
    .update(`${kind}:${value}`)
    .digest("hex")
    .slice(0, 16);
}

// Lazy: random values and the clock are read on the first count, never while a page prerenders.
function instanceId(): string {
  instance ??= randomUUID().replace(/-/g, "").slice(0, 12);
  return instance;
}

function fresh(day: string): Live {
  return { day, walletViews: 0, quotes: 0, wallets: new Set(), phoenix: new Set(), world: new Set(), dirty: false, flushedAt: 0, trailing: false };
}

function shardOf(l: Live, now: number): UsageShard {
  return {
    v: 1,
    day: l.day,
    instance: instanceId(),
    updatedAt: now,
    walletViews: l.walletViews,
    quotes: l.quotes,
    wallets: [...l.wallets],
    phoenix: [...l.phoenix],
    world: [...l.world],
  };
}

async function write(l: Live, now: number): Promise<void> {
  l.dirty = false;
  l.flushedAt = now;
  try {
    await store().putJSON(keyOf(l.day, instanceId()), shardOf(l, now));
    weekMemo = null;
  } catch (err) {
    l.dirty = true; // try again with the next count
    console.error("[usage] could not write counts", err instanceof Error ? err.message : err);
  }
}

/** This instance's counts for `now`'s day, rolling over (and writing the old day) at midnight UTC. */
function today(now: number): Live {
  const day = dayOf(now);
  if (live?.day === day) return live;
  const prev = live;
  live = fresh(day);
  if (prev?.dirty) defer(() => write(prev, now));
  return live;
}

function defer(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    // Outside a request (scripts, tests): write now, without waiting.
    void task();
  }
}

const sleep = (ms: number) =>
  new Promise<void>((r) => {
    const t = setTimeout(r, ms);
    (t as { unref?: () => void }).unref?.();
  });

function schedule(l: Live, now: number, urgent: boolean): void {
  l.dirty = true;
  const wait = urgent ? 0 : l.flushedAt + FLUSH_MS - now;
  if (wait <= 0) {
    l.flushedAt = now;
    defer(() => write(l, now));
    return;
  }
  // Inside the window: one trailing write when it ends, kept alive by `after`.
  if (l.trailing) return;
  l.trailing = true;
  defer(async () => {
    await sleep(wait);
    l.trailing = false;
    if (l.dirty) await write(l, now + wait);
  });
}

function add(set: Set<string>, v: string): boolean {
  if (set.has(v) || set.size >= MAX_SET) return false;
  set.add(v);
  return true;
}

/** A wallet's positions were read and priced for someone: one view, `quotes` liq-odds quotes. */
export function noteWalletView(address: string, quotes: number, now = Date.now()): void {
  if (!address) return;
  const l = today(now);
  l.walletViews++;
  l.quotes += Math.max(0, Math.floor(quotes));
  add(l.wallets, usageHash("wallet", address));
  schedule(l, now, false);
}

/** Liq-odds quotes served without a wallet (the public odds API). */
export function noteQuotes(n: number, now = Date.now()): void {
  if (!(n > 0)) return;
  const l = today(now);
  l.quotes += Math.floor(n);
  schedule(l, now, false);
}

/** A user-signed transaction Brace relayed: counted once per signature. */
export function noteSignature(kind: SignatureKind, signature: string, now = Date.now()): void {
  if (!SIGNATURE.test(signature)) return;
  const l = today(now);
  if (add(l[kind], usageHash(kind, signature))) schedule(l, now, true);
}

/** Write this instance's counts now (tests, shutdown hooks). */
export async function flushUsage(now = Date.now()): Promise<void> {
  if (live?.dirty) await write(live, now);
}

function emptyCounts(): UsageCounts {
  return { wallets: 0, walletViews: 0, quotes: 0, phoenixOrders: 0, worldHedges: 0 };
}

/**
 * The last `days` UTC days of usage, today included: every instance's shards
 * summed, distinct wallets and signatures unioned. This instance's unwritten
 * counts replace its own shard for today. Memoised for a minute.
 */
export function usageWeek(now = Date.now(), days = USAGE_DAYS): Promise<UsageWeek> {
  if (weekMemo && now - weekMemo.at < WEEK_TTL_MS && days === USAGE_DAYS) return weekMemo.p;
  const p = readWeek(now, days);
  if (days === USAGE_DAYS) {
    weekMemo = { at: now, p };
    p.catch(() => {
      if (weekMemo?.p === p) weekMemo = null;
    });
  }
  return p;
}

async function readWeek(now: number, days: number): Promise<UsageWeek> {
  const s = store();
  const dayKeys = Array.from({ length: days }, (_, i) => dayOf(now - i * DAY_MS)).reverse();
  const keys = (await Promise.all(dayKeys.map((d) => s.list(`${USAGE_PREFIX}/${d}/`)))).flat();
  const shards = (await Promise.all(keys.map((k) => s.getJSON<UsageShard>(k).catch(() => null)))).filter((x): x is UsageShard => !!x && x.v === 1);
  const mine = live && instance && dayKeys.includes(live.day) ? shardOf(live, now) : null;
  const all = mine ? [...shards.filter((x) => !(x.instance === mine.instance && x.day === mine.day)), mine] : shards;

  const week = { wallets: new Set<string>(), phoenix: new Set<string>(), world: new Set<string>() };
  const total = emptyCounts();
  const byDay = dayKeys.map((day) => {
    const own = all.filter((x) => x.day === day);
    const sets = { wallets: new Set<string>(), phoenix: new Set<string>(), world: new Set<string>() };
    const c = emptyCounts();
    for (const x of own) {
      c.walletViews += x.walletViews || 0;
      c.quotes += x.quotes || 0;
      for (const k of ["wallets", "phoenix", "world"] as const) {
        for (const h of x[k] ?? []) {
          sets[k].add(h);
          week[k].add(h);
        }
      }
    }
    c.wallets = sets.wallets.size;
    c.phoenixOrders = sets.phoenix.size;
    c.worldHedges = sets.world.size;
    total.walletViews += c.walletViews;
    total.quotes += c.quotes;
    return { day, ...c };
  });
  total.wallets = week.wallets.size;
  total.phoenixOrders = week.phoenix.size;
  total.worldHedges = week.world.size;
  return { v: 1, from: dayKeys[0]!, to: dayKeys[dayKeys.length - 1]!, days, ...total, byDay, shards: all.length, asOf: new Date(now).toISOString() };
}

/** Test hook: a store, and a fresh instance with nothing counted. */
export function resetUsageForTests(s: Store | null, id: string | null = null): void {
  storeOverride = s;
  instance = id;
  live = null;
  weekMemo = null;
}
