import { describe, expect, it } from "vitest";
import { memoryStore } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import type { Senders } from "./channels";
import { buildMessage, dispatch, oddsOf, ruleWants } from "./dispatch";
import { alertEvents } from "./events";
import { holdForDistance } from "@/lib/odds";
import { ALERT_HOLD_PATHS } from "./risk";
import { AlertInputError, parseRulePatch, parseSubscribe, readRules, subscribe, updateRule, viewOf } from "./service";
import { AK, newId, refreshIndex, tokenFor } from "./store";
import type { AlertLine, Subscription } from "./types";

const ENV = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", RESEND_API_KEY: "re", ALERTS_FROM_EMAIL: "a@b.co", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_BOT_USERNAME: "bot" };
const WALLET = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const BASE = "https://brace.example";
const PUSH = { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "a", auth: "b" } };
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
const PPI: EventDef = { ...FED, id: "ppi-2026-12-15", kind: "other", title: "US PPI", short: "PPI", releaseAt: Date.UTC(2026, 11, 15, 13, 30) };

function rule(extra: Partial<Subscription> = {}): Subscription {
  return {
    id: newId(Date.UTC(2026, 11, 5)),
    channel: "webpush",
    target: PUSH,
    wallet: WALLET,
    leads: [60, 15],
    minOdds: 0.05,
    kinds: [],
    confirmed: true,
    createdAt: Date.UTC(2026, 11, 5),
    ...extra,
  };
}

function pushSenders() {
  const sent: string[] = [];
  const senders: Senders = {
    async webpush(msgs) {
      sent.push(...msgs.map((m) => `${m.subId}:${m.eventId}:${m.title}`));
      return { sent: msgs.map((m) => m.subId), failed: [], gone: [], providerCalls: msgs.length };
    },
  };
  return { senders, sent };
}

describe("rule input", () => {
  it("takes basis, events and a custom odds line, and rejects nonsense", () => {
    const r = parseSubscribe({ channel: "webpush", wallet: WALLET, push: PUSH, basis: "hold", minOdds: 0.25, events: ["fed-2026-12-09", "fed-2026-12-09"] }, ENV);
    expect(r).toMatchObject({ basis: "hold", minOdds: 0.25, events: ["fed-2026-12-09"], leads: [60] });
    expect(() => parseSubscribe({ channel: "webpush", wallet: WALLET, push: PUSH, basis: "forever" }, ENV)).toThrow(AlertInputError);
    expect(() => parseSubscribe({ channel: "webpush", wallet: WALLET, push: PUSH, minOdds: 0.9 }, ENV)).toThrow(/0.5% and 50%/);
    expect(() => parseSubscribe({ channel: "webpush", wallet: WALLET, push: PUSH, events: ["../etc"] }, ENV)).toThrow(AlertInputError);
    expect(() => parseRulePatch({})).toThrow(/Nothing to change/);
    expect(parseRulePatch({ paused: true, leads: [15, 60, 15] })).toEqual({ paused: true, leads: [60, 15] });
  });
});

describe("rule management with the capability token", () => {
  it("reads, edits and pauses a rule; the owner never sees the raw address", async () => {
    const store = memoryStore();
    const res = await subscribe(parseSubscribe({ channel: "email", wallet: WALLET, email: "trader@example.com", minOdds: 0.02 }, ENV), {
      store,
      senders: { email: async (m) => ({ sent: m.map((x) => x.subId), failed: [], gone: [], providerCalls: 1 }) },
      baseUrl: BASE,
      env: ENV,
    });
    expect(res.token).toBe(tokenFor(res.id, "unsub"));
    const [v] = await readRules(store, [{ id: res.id, token: res.token }, { id: res.id, token: "x".repeat(32) }]);
    expect(v).toMatchObject({ id: res.id, to: "t•••@example.com", minOdds: 0.02, basis: "window", paused: false, confirmed: false });
    expect(JSON.stringify(v)).not.toContain("trader@");

    expect(await updateRule(store, res.id, "y".repeat(32), { paused: true })).toBeNull();
    const edited = await updateRule(store, res.id, res.token, { minOdds: 0.1, basis: "hold", paused: true });
    expect(edited).toMatchObject({ minOdds: 0.1, basis: "hold", paused: true });
    // The dispatcher's index sees the same edit through its patch documents.
    const [indexed] = await refreshIndex(store);
    expect(indexed).toMatchObject({ minOdds: 0.1, basis: "hold", paused: true });
    // Unknown rules write nothing.
    expect(await updateRule(store, newId(), tokenFor(newId(), "unsub"), { paused: false })).toBeNull();
  });

  it("drops deleted rules from the owner's list", async () => {
    const store = memoryStore();
    const s = rule();
    await store.putJSON(AK.sub(s.id), s);
    await store.putJSON(AK.unsub(s.id), { id: s.id, at: 1 });
    expect(await readRules(store, [{ id: s.id, token: tokenFor(s.id, "unsub") }])).toEqual([]);
  });

  it("shows Telegram rules as waiting until the chat is bound", () => {
    expect(viewOf(rule({ channel: "telegram", target: null })).to).toBe("Waiting for Telegram");
    expect(viewOf(rule({ channel: "telegram", target: "42" })).to).toBe("Telegram chat");
    expect(viewOf(rule()).to).toBe("This browser");
  });
});

describe("which events a rule hears about", () => {
  const broad = new Set([FED.id]);
  it("named events only, when the rule names any", () => {
    expect(ruleWants({ kinds: [], events: [PPI.id] }, PPI, broad)).toBe(true);
    expect(ruleWants({ kinds: [], events: [PPI.id] }, FED, broad)).toBe(false);
  });
  it("broad events of its kinds otherwise, and nothing while paused", () => {
    expect(ruleWants({ kinds: [] }, FED, broad)).toBe(true);
    expect(ruleWants({ kinds: [] }, PPI, broad)).toBe(false);
    expect(ruleWants({ kinds: ["cpi"] }, FED, broad)).toBe(false);
    expect(ruleWants({ kinds: [], paused: true }, FED, broad)).toBe(false);
  });
});

describe("hold-through basis", () => {
  it("reads the engine's hold-through figure, which grows with time to the window", () => {
    const at = (hoursBefore: number) =>
      holdForDistance(0.0306, "long", "SOL", "crypto", 0.7, FED, [FED], FED.releaseAt - hoursBefore * 3600_000, { paths: ALERT_HOLD_PATHS }).touch;
    const hour = at(1);
    const day = at(24);
    const week = at(4.3 * 24);
    expect(day).toBeGreaterThan(hour);
    expect(week).toBeGreaterThan(day);
    // The plan's check: a 20x long (3.06% to liq) held 4.3 days at 70% vol touches about 68% of the time.
    expect(week).toBeGreaterThan(0.55);
    expect(week).toBeLessThan(0.85);
  });

  it("measures the line against the rule's basis and says so in the message", async () => {
    const line: AlertLine = { symbol: "SOL", side: "long", leverage: 20, withEvent: 0.03, quiet: 0.001, hold: 0.4, ticketKey: "SOL-0" };
    expect(oddsOf(line, "window")).toBe(0.03);
    expect(oddsOf(line, "hold")).toBe(0.4);
    const m = buildMessage(rule({ basis: "hold" }), FED, 60, [line], BASE);
    expect(m.title).toContain("40% liq odds holding through Fed");
    expect(m.body).toContain("3.0% of it in the 90 minutes");
    expect(m.url).toContain(`/w/${WALLET}/n/SOL-0`);

    const store = memoryStore();
    const windowRule = rule({ id: newId(1), minOdds: 0.05 });
    const holdRule = rule({ id: newId(2), minOdds: 0.05, basis: "hold" });
    const paused = rule({ id: newId(3), minOdds: 0.01, paused: true });
    for (const s of [windowRule, holdRule, paused]) await store.putJSON(AK.sub(s.id), s);
    const { senders, sent } = pushSenders();
    const report = await dispatch({ store, events: [FED], broad: new Set([FED.id]), risk: async () => [line], senders, baseUrl: BASE, now: FED.releaseAt - 50 * 60_000 });
    // 3% window odds is under the window rule's 5% line; 40% hold odds is over the hold rule's.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(holdRule.id);
    expect(report.skippedBelowThreshold).toBe(1);
  });
});

describe("alert events", () => {
  it("lists the macro slate and high-impact rows as broad, medium rows for named rules only", () => {
    const now = Date.UTC(2026, 11, 5, 12);
    const { events, broad } = alertEvents(now);
    const ids = events.map((e) => e.id);
    expect(ids).toContain("fed-2026-12-09");
    expect(ids).toContain("cpi-2026-12-10");
    expect(ids).toContain("ppi-2026-12-15");
    expect(broad.has("fed-2026-12-09")).toBe(true);
    expect(broad.has("ppi-2026-12-15")).toBe(false);
    // Sorted, deduplicated, and nothing far in the past.
    expect(new Set(ids).size).toBe(ids.length);
    expect(events.every((e, i) => i === 0 || events[i - 1]!.releaseAt <= e.releaseAt)).toBe(true);
    expect(events.every((e) => e.releaseAt >= now - 86_400_000)).toBe(true);
  });
});
