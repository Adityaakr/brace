/**
 * Alert subscriptions on the shared Brace store (Postgres on Railway in production).
 *
 * Layout (every write is a new or whole document, never read-modify-write,
 * so concurrent subscribes cannot lose each other):
 *   alerts/subs/<id>.json             the subscription as created
 *   alerts/patch/<ts>-<id>.json       later changes (email confirmed, Telegram chat bound)
 *   alerts/unsub/<id>.json            tombstone
 *   alerts/index.json                 compacted view, rebuilt incrementally by the dispatcher
 *   alerts/sent/<event>/<lead>.json   ids already alerted for that event and lead
 *
 * Refreshing the index costs 3 list calls + 1 read + one read per document
 * created since the last refresh, instead of one read per subscription.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Store } from "@/lib/receipts/store";
import type { Subscription } from "./types";

export const AK = {
  sub: (id: string) => `alerts/subs/${id}.json`,
  patch: (id: string, at: number) => `alerts/patch/${at.toString(36).padStart(9, "0")}-${id}.json`,
  unsub: (id: string) => `alerts/unsub/${id}.json`,
  index: () => "alerts/index.json",
  sent: (eventId: string, lead: number) => `alerts/sent/${eventId}/${lead}.json`,
  /** The rule's latest whole state, for its owner's reads (the dispatcher keeps using patches). */
  state: (id: string) => `alerts/state/${id}.json`,
};

const ID_RE = /^[0-9a-z]{9}[0-9a-f]{12}$/;

export function newId(now = Date.now()): string {
  return now.toString(36).padStart(9, "0") + randomBytes(6).toString("hex");
}

export const isId = (s: string) => ID_RE.test(s);

let devSecret: string | null = null;
function secret(): string {
  const s = process.env.ALERTS_SECRET ?? process.env.BRACE_ATTEST_SECRET ?? process.env.CRON_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.VERCEL_ENV === "production") throw new Error("ALERTS_SECRET must be set (16+ chars) in production");
  devSecret ??= randomBytes(24).toString("hex");
  return devSecret;
}

/** What a capability token lets its holder do; each purpose signs differently. */
export type TokenPurpose = "unsub" | "confirm" | "telegram" | "restore" | "rem-confirm";

/** Capability token for unsubscribe / confirm links: no lookup table needed. */
export function tokenFor(id: string, purpose: TokenPurpose): string {
  return createHmac("sha256", secret()).update(`${purpose}:${id}`).digest("base64url").slice(0, 32);
}

export function checkToken(id: string, purpose: TokenPurpose, token: string): boolean {
  if (!isId(id)) return false;
  const a = Buffer.from(tokenFor(id, purpose));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface Index {
  builtAt: number;
  /** Last patch key applied. */
  patchCursor: string;
  subs: Subscription[];
}

export interface IoCount {
  reads: number;
  writes: number;
}

export async function createSubscription(store: Store, sub: Subscription): Promise<void> {
  await store.putJSON(AK.sub(sub.id), sub);
}

export type SubscriptionPatch = Partial<Pick<Subscription, "confirmed" | "target" | "leads" | "minOdds" | "kinds" | "basis" | "events" | "paused">>;

/**
 * Change a subscription: a new patch document for the dispatcher's index, and
 * the rule's whole latest state for its owner's reads. Only the owner (and the
 * one-time confirm or Telegram bind) writes a rule, so the state document has
 * one writer at a time.
 */
export async function patchSubscription(store: Store, id: string, patch: SubscriptionPatch, now = Date.now()): Promise<Subscription | null> {
  const cur = await getSubscription(store, id);
  if (!cur) return null;
  const next = { ...cur, ...patch, id };
  await store.putJSON(AK.state(id), next);
  await store.putJSON(AK.patch(id, now), { id, patch });
  return next;
}

export async function deleteSubscription(store: Store, id: string, now = Date.now()) {
  await store.putJSON(AK.unsub(id), { id, at: now });
}

/** A subscription as it stands now: its latest state, else as created. Null when deleted or unknown. */
export async function getSubscription(store: Store, id: string): Promise<Subscription | null> {
  if (!isId(id)) return null;
  const [state, gone] = await Promise.all([store.getJSON<Subscription>(AK.state(id)), store.getJSON(AK.unsub(id))]);
  if (gone) return null;
  return state ?? store.getJSON<Subscription>(AK.sub(id));
}

const idOf = (key: string) => key.slice(key.lastIndexOf("/") + 1).replace(/\.json$/, "");

/**
 * Bring the compacted index up to date: add new subscriptions, apply patches
 * newer than the cursor, drop tombstoned ones. Writes the index back only when
 * something changed.
 */
export async function refreshIndex(store: Store, io: IoCount = { reads: 0, writes: 0 }, now = Date.now()): Promise<Subscription[]> {
  const [index, subKeys, patchKeys, unsubKeys] = await Promise.all([
    store.getJSON<Index>(AK.index()),
    store.list("alerts/subs/"),
    store.list("alerts/patch/"),
    store.list("alerts/unsub/"),
  ]);
  io.reads += 4;
  const gone = new Set(unsubKeys.map(idOf));
  const byId = new Map((index?.subs ?? []).map((s) => [s.id, s]));
  let changed = !index;
  // New subscriptions: keys not yet in the index (and not already unsubscribed).
  const fresh = subKeys.map(idOf).filter((id) => !byId.has(id) && !gone.has(id));
  const docs = await mapLimit(fresh, 8, (id) => store.getJSON<Subscription>(AK.sub(id)));
  io.reads += fresh.length;
  // The key is the source of truth for the id.
  docs.forEach((d, i) => d && byId.set(fresh[i], { ...d, id: fresh[i] }));
  if (fresh.length) changed = true;
  // Patches in time order after the cursor.
  const cursor = index?.patchCursor ?? "";
  const newPatches = patchKeys.filter((k) => k > cursor);
  const patches = await mapLimit(newPatches, 8, (k) => store.getJSON<{ id: string; patch: Partial<Subscription> }>(k));
  io.reads += newPatches.length;
  for (const p of patches) {
    const s = p && byId.get(p.id);
    if (s) byId.set(s.id, { ...s, ...p.patch });
  }
  if (newPatches.length) changed = true;
  for (const id of gone) if (byId.delete(id)) changed = true;
  const subs = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  if (changed) {
    await store.putJSON(AK.index(), { builtAt: now, patchCursor: newPatches.at(-1) ?? cursor, subs } satisfies Index);
    io.writes++;
  }
  return subs;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}
