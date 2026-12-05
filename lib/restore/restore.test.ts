import { describe, expect, it } from "vitest";
import type { Senders } from "@/lib/alerts/channels";
import { AK, newId, tokenFor } from "@/lib/alerts/store";
import type { Subscription } from "@/lib/alerts/types";
import { runMinute } from "@/lib/jobs/minute";
import { memoryStore, type Store } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import {
  bindReminderTelegram,
  cancelReminder,
  confirmReminder,
  dueSlots,
  markRestored,
  parseRegister,
  readReminder,
  registerReminder,
  reminderFor,
  restoredOf,
  restoreMessage,
  RestoreInputError,
  RETRY_SPAN_MS,
  RK,
  sendDueRestores,
} from "./service";

const ENV = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", RESEND_API_KEY: "re", ALERTS_FROM_EMAIL: "a@b.co", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_BOT_USERNAME: "brace_bot" };
const WALLET = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const SIG = "5".repeat(88);
const BASE = "https://brace.example";
const PUSH = { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "a", auth: "b" } };
const MIN = 60_000;
const FED: EventDef = {
  id: "fed-2026-12-09",
  kind: "fomc",
  title: "Fed decision",
  short: "Fed",
  releaseAt: Date.UTC(2026, 11, 9, 19, 0),
  sourceZone: "America/New_York",
  source: { name: "Fed", url: "https://federalreserve.gov" },
  moves: ["crypto"],
};

const input = (extra: Record<string, unknown> = {}) =>
  parseRegister({
    wallet: WALLET,
    symbol: "SOL",
    subaccountIndex: 0,
    side: "long",
    originalSize: 10,
    cutSize: 6,
    targetLeverage: 5,
    slippageBps: 50,
    eventId: FED.id,
    offsetMin: 60,
    cutSignature: SIG,
    channel: { kind: "webpush", push: PUSH },
    ...extra,
  });

function senders(fail: Set<string> = new Set(), gone: Set<string> = new Set()) {
  const seen: { channel: string; id: string; title: string; url: string }[] = [];
  const mk =
    (channel: string) =>
    async (msgs: { subId: string; title: string; url: string }[]) => {
      const sent: string[] = [];
      const failed: string[] = [];
      const g: string[] = [];
      for (const m of msgs) {
        seen.push({ channel, id: m.subId, title: m.title, url: m.url });
        (gone.has(m.subId) ? g : fail.has(m.subId) ? failed : sent).push(m.subId);
      }
      return { sent, failed, gone: g, providerCalls: msgs.length };
    };
  const s: Senders = { webpush: mk("webpush"), email: mk("email"), telegram: mk("telegram") };
  return { s, seen };
}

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

describe("registering a restore reminder", () => {
  it("validates the cut and the channel", () => {
    expect(() => input({ cutSize: 11 })).toThrow(/no more than the original/);
    expect(() => input({ offsetMin: 45 })).toThrow(/offsetMin/);
    expect(() => input({ cutSignature: "abc" })).toThrow(RestoreInputError);
    expect(() => input({ channel: { kind: "pigeon" } })).toThrow(/Pick where to send/);
    expect(input({ channel: { kind: "email", email: " Me@Example.com " } }).channel).toEqual({ kind: "email", email: "me@example.com" });
  });

  it("stores one reminder per cut, filed under the slot it fires in", async () => {
    const store = memoryStore();
    const now = FED.releaseAt - 30 * MIN;
    const a = await registerReminder(input(), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV, now });
    expect(a).toMatchObject({ restoreAt: FED.releaseAt + 60 * MIN, confirmed: true, due: false, next: { kind: "none" } });
    expect(a.url).toBe(`${BASE}/w/${WALLET}/restore/${a.id}?t=${tokenFor(a.id, "restore")}`);
    // Retried POST for the same cut: the same reminder.
    const b = await registerReminder(input(), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV, now });
    expect(b.id).toBe(a.id);
    expect(await store.list("timeout/rem/fed-2026-12-09/60/")).toHaveLength(1);
    const r = await reminderFor(store, a.id, tokenFor(a.id, "restore"));
    expect(r).toMatchObject({ originalSize: 10, cutSize: 6, eventShort: "Fed", channel: "webpush" });
    expect(await reminderFor(store, a.id, tokenFor(a.id, "unsub"))).toBeNull();
  });

  it("refuses events Brace does not know and channels the deployment lacks", async () => {
    const store = memoryStore();
    await expect(registerReminder(input({ eventId: "made-up-1" }), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV })).rejects.toThrow(/calendar/);
    await expect(registerReminder(input({ channel: { kind: "telegram" } }), { store, events: [FED], senders: {}, baseUrl: BASE, env: {} })).rejects.toThrow(/Telegram/);
  });

  it("reuses a confirmed alert rule's channel for the same wallet only", async () => {
    const store = memoryStore();
    const rule: Subscription = { id: newId(), channel: "telegram", target: "777", wallet: WALLET, leads: [60], minOdds: 0.02, kinds: [], confirmed: true, createdAt: 1 };
    await store.putJSON(AK.sub(rule.id), rule);
    const ok = await registerReminder(input({ channel: { kind: "rule", id: rule.id, token: tokenFor(rule.id, "unsub") } }), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV, now: FED.releaseAt - MIN });
    expect((await readReminder(store, ok.id))!).toMatchObject({ channel: "telegram", target: "777", confirmed: true });
    await expect(
      registerReminder(input({ wallet: "9Rru1111111111111111111111111111111111111111", cutSignature: "6".repeat(88), channel: { kind: "rule", id: rule.id, token: tokenFor(rule.id, "unsub") } }), {
        store,
        events: [FED],
        senders: {},
        baseUrl: BASE,
        env: ENV,
      }),
    ).rejects.toThrow(/not on this device/);
  });

  it("email needs one click; Telegram binds from the start link; cancel stops the send", async () => {
    const store = memoryStore();
    const { s, seen } = senders();
    const e = await registerReminder(input({ channel: { kind: "email", email: "me@example.com" } }), { store, events: [FED], senders: s, baseUrl: BASE, env: ENV, now: FED.releaseAt - MIN });
    expect(e).toMatchObject({ confirmed: false, next: { kind: "check-email" } });
    expect(seen[0]!.title).toContain("Confirm your SOL restore reminder");
    expect(await confirmReminder(store, e.id, "x".repeat(32))).toBeNull();
    expect((await confirmReminder(store, e.id, tokenFor(e.id, "rem-confirm")))!.confirmed).toBe(true);

    const t = await registerReminder(input({ cutSignature: "7".repeat(88), channel: { kind: "telegram" } }), { store, events: [FED], senders: s, baseUrl: BASE, env: ENV, now: FED.releaseAt - MIN });
    expect(t.next.kind).toBe("open-telegram");
    const arg = (t.next as { url: string }).url.split("start=")[1]!;
    expect(arg.startsWith("r")).toBe(true);
    expect(arg.length).toBeLessThanOrEqual(64);
    expect(await bindReminderTelegram(store, arg, 42)).toBe(true);
    expect((await readReminder(store, t.id))!).toMatchObject({ target: "42", confirmed: true });

    expect(await cancelReminder(store, t.id, tokenFor(t.id, "restore"))).toBe(true);
    expect((await readReminder(store, t.id))!).toMatchObject({ target: null, confirmed: false });
  });

  it("marks a signed restore", async () => {
    const store = memoryStore();
    const a = await registerReminder(input(), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV });
    expect(await markRestored(store, a.id, "bad".repeat(11), SIG)).toBe(false);
    expect(await markRestored(store, a.id, tokenFor(a.id, "restore"), "8".repeat(88), 5)).toBe(true);
    expect(await restoredOf(store, a.id)).toEqual({ signature: "8".repeat(88), at: 5 });
  });
});

describe("sending restore links", () => {
  it("knows which slots are open from the event list alone", () => {
    expect(dueSlots([FED], FED.releaseAt - MIN)).toEqual([]);
    expect(dueSlots([FED], FED.releaseAt + 61 * MIN).map((x) => x.offsetMin)).toEqual([30, 60]);
    expect(dueSlots([FED], FED.releaseAt + 60 * MIN + RETRY_SPAN_MS + 1).map((x) => x.offsetMin)).toEqual([120]);
    expect(dueSlots([FED], FED.releaseAt + 4 * 3600_000 + RETRY_SPAN_MS)).toEqual([]);
  });

  it("does no storage I/O on an idle minute", async () => {
    const store = counted();
    const { s } = senders();
    const r = await sendDueRestores({ store, events: [FED], senders: s, baseUrl: BASE, now: FED.releaseAt - 3 * 3600_000 });
    expect(r.slots).toEqual([]);
    expect(store.reads + store.writes + store.lists).toBe(0);
  });

  it("sends each link once when the window closes, then only reads the marker", async () => {
    const store = counted();
    const { s, seen } = senders();
    const a = await registerReminder(input(), { store, events: [FED], senders: s, baseUrl: BASE, env: ENV, now: FED.releaseAt - 10 * MIN });
    const early = await sendDueRestores({ store, events: [FED], senders: s, baseUrl: BASE, now: FED.releaseAt + 59 * MIN });
    expect(early.sent).toBe(0);
    const r = await sendDueRestores({ store, events: [FED], senders: s, baseUrl: BASE, now: FED.releaseAt + 61 * MIN });
    expect(r.sent).toBe(1);
    expect(seen.filter((x) => x.id === a.id)).toHaveLength(1);
    expect(seen[0]!.url).toContain(`/restore/${a.id}?t=`);
    expect(seen[0]!.title).toBe("Restore your SOL long: the Fed window has closed");
    store.reads = store.writes = store.lists = 0;
    const again = await sendDueRestores({ store, events: [FED], senders: s, baseUrl: BASE, now: FED.releaseAt + 62 * MIN });
    expect(again.sent).toBe(0);
    expect(store.lists).toBe(0);
    expect(store.writes).toBe(0);
  });

  it("retries a failed send and reports it once retries run out", async () => {
    const store = memoryStore();
    const a = await registerReminder(input(), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV, now: FED.releaseAt - MIN });
    const { s } = senders(new Set([a.id]));
    let exhausted = 0;
    for (let i = 0; i < 6; i++) {
      const r = await sendDueRestores({ store, events: [FED], senders: s, baseUrl: BASE, now: FED.releaseAt + (61 + i) * MIN });
      exhausted += r.exhausted.length;
    }
    expect(exhausted).toBe(1);
    const marker = await store.getJSON<{ done: boolean; failed: string[] }>(RK.slot(FED.id, 60));
    expect(marker).toMatchObject({ done: true, failed: [a.id] });
  });

  it("gives an unconfirmed reminder a grace period, then stops listing its slot", async () => {
    const store = counted();
    await registerReminder(input({ channel: { kind: "email", email: "me@example.com" } }), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV, now: FED.releaseAt - MIN });
    const { s } = senders();
    const a = await sendDueRestores({ store, events: [FED], senders: s, baseUrl: BASE, now: FED.releaseAt + 61 * MIN });
    expect(a.sent).toBe(0);
    const b = await sendDueRestores({ store, events: [FED], senders: s, baseUrl: BASE, now: FED.releaseAt + 80 * MIN });
    expect(b.exhausted).toEqual([]);
    store.lists = 0;
    await sendDueRestores({ store, events: [FED], senders: s, baseUrl: BASE, now: FED.releaseAt + 81 * MIN });
    expect(store.lists).toBe(0);
  });

  it("says what was cut, the slippage cap and what skipping means", () => {
    const m = restoreMessage(
      { id: newId(), wallet: WALLET, symbol: "SOL", subaccountIndex: 0, side: "long", originalSize: 10, cutSize: 6, targetLeverage: 5, slippageBps: 50, eventId: FED.id, eventTitle: "Fed decision", eventShort: "Fed", releaseAt: FED.releaseAt, offsetMin: 60, restoreAt: FED.releaseAt + 60 * MIN, cutSignature: SIG, channel: "telegram", target: "1", confirmed: true, createdAt: 0 },
      BASE,
    );
    expect(m.kind).toBe("restore");
    expect(m.body).toBe("Timeout cut 6.00 SOL before Fed decision. One tap buys it back with a 0.50% slippage cap; you review and sign. Skip it and your position stays near 5.0x.");
    expect(m.url).toContain("utm_source=timeout&utm_medium=telegram");
  });
});

describe("the minute job", () => {
  it("runs alerts and restores together and pages the operator when a restore cannot be delivered", async () => {
    const store = memoryStore();
    const a = await registerReminder(input(), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV, now: FED.releaseAt - MIN });
    const { s } = senders(new Set(), new Set([a.id]));
    const paged: string[] = [];
    const report = await runMinute({
      store,
      senders: s,
      baseUrl: BASE,
      now: FED.releaseAt + 61 * MIN,
      alerts: { events: [FED], broad: new Set([FED.id]) },
      restoreEvents: [FED],
      risk: async () => [],
      ops: async (x) => void paged.push(x.title),
    });
    expect(report.ok).toBe(true);
    expect(paged).toEqual(["1 Timeout restore link could not be delivered"]);
  });

  it("reports a crashed step instead of throwing", async () => {
    const store = memoryStore();
    const broken: Store = { ...store, list: async () => Promise.reject(new Error("blob down")) };
    await registerReminder(input(), { store, events: [FED], senders: {}, baseUrl: BASE, env: ENV, now: FED.releaseAt - MIN });
    const paged: string[] = [];
    const report = await runMinute({
      store: broken,
      senders: {},
      baseUrl: BASE,
      now: FED.releaseAt + 61 * MIN,
      alerts: { events: [], broad: new Set() },
      restoreEvents: [FED],
      risk: async () => [],
      ops: async (x) => void paged.push(x.title),
    });
    expect(report.ok).toBe(false);
    expect(report.restores).toEqual({ error: "blob down" });
    expect(paged).toEqual(["Timeout restore run failed"]);
  });
});
