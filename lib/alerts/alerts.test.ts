import { describe, expect, it, vi } from "vitest";
import { memoryStore, type Store } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import { resendSender, type Senders, type SendResult } from "./channels";
import { buildMessage, dispatch, dueSlots, type RiskFn } from "./dispatch";
import { AlertInputError, bindTelegram, confirm, parseSubscribe, subscribe, unsubscribe } from "./service";
import { AK, checkToken, newId, refreshIndex, tokenFor } from "./store";
import type { AlertLine, Subscription } from "./types";

const ENV = {
  RESEND_API_KEY: "re_x",
  ALERTS_FROM_EMAIL: "Brace <alerts@example.com>",
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub",
  VAPID_PRIVATE_KEY: "priv",
  TELEGRAM_BOT_TOKEN: "t",
  TELEGRAM_BOT_USERNAME: "brace_bot",
};
const WALLET = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const JOBS: EventDef = {
  id: "jobs-2026-12-04",
  kind: "jobs",
  title: "US jobs report (November)",
  short: "Jobs",
  releaseAt: Date.UTC(2026, 11, 4, 13, 30),
  sourceZone: "America/New_York",
  source: { name: "BLS", url: "https://bls.gov" },
  moves: ["crypto"],
};
const BASE = "https://brace.example";
const LINE: AlertLine = { symbol: "SOL", side: "long", leverage: 20, withEvent: 0.094, quiet: 0.0006 };

function sub(i: number, extra: Partial<Subscription> = {}): Subscription {
  return {
    id: newId(Date.UTC(2026, 11, 3) + i),
    channel: "email",
    target: `u${i}@example.com`,
    wallet: WALLET,
    leads: [60, 15],
    minOdds: 0.02,
    kinds: [],
    confirmed: true,
    createdAt: Date.UTC(2026, 11, 3),
    ...extra,
  };
}

const put = (store: Store, s: Subscription) => store.putJSON(AK.sub(s.id), s);

/** A store that counts calls, to assert IO. */
function counted(): Store & { reads: number; writes: number; lists: number } {
  const s = memoryStore();
  const c = {
    kind: s.kind,
    reads: 0,
    writes: 0,
    lists: 0,
    async getJSON<T>(k: string) {
      c.reads++;
      return s.getJSON<T>(k);
    },
    async putJSON(k: string, v: unknown) {
      c.writes++;
      return s.putJSON(k, v);
    },
    async list(p: string) {
      c.lists++;
      return s.list(p);
    },
  };
  return c;
}

const okSender = (): SendResult & { calls: number } => ({ sent: [], failed: [], gone: [], providerCalls: 0, calls: 0 });
function fakeSenders() {
  const seen = { email: [] as string[], webpush: [] as string[], telegram: [] as string[], emailBatches: 0 };
  const senders: Senders = {
    async email(msgs) {
      seen.emailBatches += Math.ceil(msgs.length / 100);
      seen.email.push(...msgs.map((m) => m.subId));
      return { ...okSender(), sent: msgs.map((m) => m.subId), providerCalls: Math.ceil(msgs.length / 100) };
    },
    async webpush(msgs) {
      seen.webpush.push(...msgs.map((m) => m.subId));
      return { ...okSender(), sent: msgs.slice(1).map((m) => m.subId), gone: msgs.slice(0, 1).map((m) => m.subId), providerCalls: msgs.length };
    },
    async telegram(msgs) {
      seen.telegram.push(...msgs.map((m) => m.subId));
      return { ...okSender(), sent: msgs.map((m) => m.subId), providerCalls: msgs.length };
    },
  };
  return { senders, seen };
}

describe("dueSlots", () => {
  it("fires the hour-ahead alert 20-90 min out and the 15-minute one after", () => {
    expect(dueSlots([JOBS], JOBS.releaseAt - 91 * 60_000)).toEqual([]);
    expect(dueSlots([JOBS], JOBS.releaseAt - 85 * 60_000)[0].lead).toBe(60);
    expect(dueSlots([JOBS], JOBS.releaseAt - 21 * 60_000)[0].lead).toBe(60);
    expect(dueSlots([JOBS], JOBS.releaseAt - 14 * 60_000)[0].lead).toBe(15);
    expect(dueSlots([JOBS], JOBS.releaseAt + 1)).toEqual([]);
  });
});

describe("message", () => {
  it("names the position, the odds, the quiet comparison and deep-links the ticket", () => {
    const m = buildMessage(sub(1), JOBS, 61, [LINE, { ...LINE, symbol: "BTC", withEvent: 0.03 }], BASE);
    expect(m.title).toBe("SOL long 20x: 9.4% liq odds into Jobs in 1 hour");
    expect(m.body).toContain("0.06% on a quiet day");
    expect(m.body).toContain("1 more position at risk");
    expect(m.url).toBe(`${BASE}/w/${WALLET}?e=jobs-2026-12-04&utm_source=alert&utm_medium=email#positions`);
  });

  it("deep-links the riskiest position's Neutralize ticket when its key is known", () => {
    const m = buildMessage(sub(1), JOBS, 61, [{ ...LINE, ticketKey: "SOL-1" }, { ...LINE, symbol: "BTC", withEvent: 0.03, ticketKey: "BTC-0" }], BASE);
    expect(m.url).toBe(`${BASE}/w/${WALLET}/n/SOL-1?e=jobs-2026-12-04&utm_source=alert&utm_medium=email`);
  });
});

describe("dispatch", () => {
  it("scores each wallet once, batches email, and is idempotent", async () => {
    const store = counted();
    // 250 email subscribers on 3 wallets, 1 below threshold, 1 unconfirmed.
    const wallets = [WALLET, "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", "So11111111111111111111111111111111111111112"];
    for (let i = 0; i < 250; i++) await put(store, sub(i, { wallet: wallets[i % 3] }));
    await put(store, sub(900, { minOdds: 0.5 }));
    await put(store, sub(901, { confirmed: false }));
    const risk = vi.fn<RiskFn>(async () => [LINE]);
    const { senders, seen } = fakeSenders();
    const now = JOBS.releaseAt - 50 * 60_000;
    const r = await dispatch({ store, events: [JOBS], risk, senders, baseUrl: BASE, now });
    expect(risk).toHaveBeenCalledTimes(3);
    expect(r.riskComputations).toBe(3);
    expect(r.sent.email).toBe(250);
    expect(seen.emailBatches).toBe(3);
    expect(r.providerCalls).toBe(3);
    expect(r.skippedBelowThreshold).toBe(1);
    expect(r.events).toEqual([{ id: JOBS.id, lead: 60 }]);
    // A second run in the same slot does nothing and reads one marker.
    const before = store.reads;
    const r2 = await dispatch({ store, events: [JOBS], risk, senders, baseUrl: BASE, now: now + 60_000 });
    expect(r2.events).toEqual([]);
    expect(store.reads - before).toBe(1);
    expect(risk).toHaveBeenCalledTimes(3);
  });

  it("tombstones push endpoints that are gone and routes per channel", async () => {
    const store = memoryStore();
    const a = sub(1, { channel: "webpush", target: { endpoint: "https://push.example/a", keys: { p256dh: "k", auth: "a" } } });
    const b = sub(2, { channel: "webpush", target: { endpoint: "https://push.example/b", keys: { p256dh: "k", auth: "a" } } });
    const t = sub(3, { channel: "telegram", target: "12345" });
    for (const s of [a, b, t]) await store.putJSON(AK.sub(s.id), s);
    const { senders, seen } = fakeSenders();
    const r = await dispatch({ store, events: [JOBS], risk: async () => [LINE], senders, baseUrl: BASE, now: JOBS.releaseAt - 10 * 60_000 });
    expect(seen.webpush).toHaveLength(2);
    expect(seen.telegram).toEqual([t.id]);
    expect(r.sent).toEqual({ webpush: 1, email: 0, telegram: 1 });
    expect(await store.getJSON(AK.unsub(a.id))).not.toBeNull();
    expect((await refreshIndex(store)).map((s) => s.id)).toEqual([b.id, t.id]);
  });

  it("does nothing (and reads nothing but markers) outside any alert window", async () => {
    const store = counted();
    const r = await dispatch({ store, events: [JOBS], risk: async () => [LINE], senders: {}, baseUrl: BASE, now: JOBS.releaseAt - 5 * 3_600_000 });
    expect(r.events).toEqual([]);
    expect(store.reads + store.lists).toBe(0);
  });
});

describe("incremental index", () => {
  it("reads only documents created since the last refresh", async () => {
    const store = counted();
    for (let i = 0; i < 50; i++) await put(store, sub(i));
    await refreshIndex(store);
    const r0 = store.reads;
    const s = sub(60);
    await store.putJSON(AK.sub(s.id), s);
    const io = { reads: 0, writes: 0 };
    const subs = await refreshIndex(store, io);
    expect(subs).toHaveLength(51);
    expect(store.reads - r0).toBe(2); // index + the one new document
    expect(io.writes).toBe(1);
    // Nothing new: no index rewrite.
    const io2 = { reads: 0, writes: 0 };
    await refreshIndex(store, io2);
    expect(io2.writes).toBe(0);
  });
});

describe("subscribe flow", () => {
  it("validates input and only offers channels this deployment has configured", () => {
    expect(() => parseSubscribe({ channel: "email", wallet: WALLET, email: "a@b.co" }, {})).toThrow(/not set up/);
    expect(() => parseSubscribe({ channel: "email", wallet: "nope", email: "a@b.co" }, ENV)).toThrow(/Solana/);
    expect(() => parseSubscribe({ channel: "email", wallet: WALLET, email: "not-an-email" }, ENV)).toThrow(AlertInputError);
    expect(() => parseSubscribe({ channel: "email", wallet: WALLET, email: "a@b.co", leads: [5] }, ENV)).toThrow(/leads/);
    expect(() => parseSubscribe({ channel: "webpush", wallet: WALLET, push: { endpoint: "http://x", keys: { p256dh: "a", auth: "b" } } }, ENV)).toThrow(
      /PushSubscription/,
    );
    expect(parseSubscribe({ channel: "email", wallet: WALLET, email: " A@B.co " }, ENV)).toMatchObject({ email: "a@b.co", leads: [60], minOdds: 0.02 });
  });

  it("email needs the confirmation link; push is confirmed by the browser grant", async () => {
    const store = memoryStore();
    const { senders, seen } = fakeSenders();
    const r = await subscribe(parseSubscribe({ channel: "email", wallet: WALLET, email: "a@b.co" }, ENV), { store, senders, baseUrl: BASE, env: ENV });
    expect(r).toMatchObject({ confirmed: false, next: { kind: "check-email" } });
    expect(seen.email).toEqual([r.id]);
    expect((await refreshIndex(store))[0].confirmed).toBe(false);
    expect(await confirm(store, r.id, "wrong-token-wrong-token-wrong-to")).toBe(false);
    expect(await confirm(store, r.id, tokenFor(r.id, "confirm"))).toBe(true);
    expect((await refreshIndex(store))[0].confirmed).toBe(true);
    // Stored fields: nothing beyond what the channel needs.
    const doc = await store.getJSON<Subscription>(AK.sub(r.id));
    expect(Object.keys(doc!).sort()).toEqual(["basis", "channel", "confirmed", "createdAt", "events", "id", "kinds", "leads", "minOdds", "paused", "target", "wallet"]);
    const p = await subscribe(
      parseSubscribe({ channel: "webpush", wallet: WALLET, push: { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "a", auth: "b" } } }, ENV),
      { store, senders, baseUrl: BASE, env: ENV },
    );
    expect(p.confirmed).toBe(true);
  });

  it("telegram binds the chat from the /start deep link", async () => {
    const store = memoryStore();
    const r = await subscribe(parseSubscribe({ channel: "telegram", wallet: WALLET }, ENV), { store, senders: {}, baseUrl: BASE, env: ENV });
    expect(r.next.kind).toBe("open-telegram");
    const arg = (r.next as { url: string }).url.split("start=")[1];
    expect(await bindTelegram(store, "junk", 1)).toBe(false);
    expect(await bindTelegram(store, arg, 777)).toBe(true);
    const [s] = await refreshIndex(store);
    expect(s).toMatchObject({ target: "777", confirmed: true });
  });

  it("unsubscribe needs the capability token and removes the subscription", async () => {
    const store = memoryStore();
    const s = sub(1);
    await store.putJSON(AK.sub(s.id), s);
    expect(await unsubscribe(store, s.id, "x")).toBe(false);
    expect(await unsubscribe(store, s.id, tokenFor(s.id, "unsub"))).toBe(true);
    expect(await refreshIndex(store)).toEqual([]);
    expect(checkToken(s.id, "confirm", tokenFor(s.id, "unsub"))).toBe(false);
  });
});

describe("resend sender", () => {
  it("sends 100 emails per HTTP call with one-click unsubscribe headers", async () => {
    const calls: { body: { headers: Record<string, string> }[] }[] = [];
    const f = (async (_u: string, init: RequestInit) => {
      calls.push({ body: JSON.parse(String(init.body)) });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const send = resendSender("k", "Brace <a@b.co>", f);
    const msgs = Array.from({ length: 205 }, (_, i) => ({ ...buildMessage(sub(i), JOBS, 60, [LINE], BASE), to: `u${i}@x.co`, unsubscribeUrl: `${BASE}/u` }));
    const r = await send(msgs);
    expect(calls.map((c) => c.body.length)).toEqual([100, 100, 5]);
    expect(r.sent).toHaveLength(205);
    expect(calls[0].body[0].headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });
});
