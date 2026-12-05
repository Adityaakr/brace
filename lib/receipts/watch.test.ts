import { describe, expect, it } from "vitest";

import type { Commitment } from "./commit";
import { RECEIPT_EVENTS, receiptEvent } from "./events";
import { opsChannels, sendOpsAlert } from "./ops";
import { memoryStore } from "./store";
import { dueTimes, judge, watched } from "./watch";

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const FED = receiptEvent("fed-2026-12-09")!;

describe("judging week's releases", () => {
  it("covers Dec 8 trade, Dec 9 Fed, Dec 10 CPI and Dec 15 PPI at their official times", () => {
    const at = (id: string) => iso(receiptEvent(id)!.releaseAt);
    expect(at("trade-2026-12-08")).toBe("2026-12-08T13:30:00.000Z");
    expect(at("fed-2026-12-09")).toBe("2026-12-09T19:00:00.000Z");
    expect(at("cpi-2026-12-10")).toBe("2026-12-10T13:30:00.000Z");
    expect(at("ppi-2026-12-15")).toBe("2026-12-15T13:30:00.000Z");
    expect(receiptEvent("ppi-2026-12-15")).toMatchObject({ kind: "other", moves: ["crypto", "equities", "commodities", "fx", "other"] });
    expect(receiptEvent("trade-2026-12-08")).toMatchObject({ kind: "other", moves: ["fx"] });
    const times = RECEIPT_EVENTS.map((e) => e.releaseAt);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(RECEIPT_EVENTS.map((e) => e.id)).size).toBe(RECEIPT_EVENTS.length);
  });

  it("puts the Fed's snapshot at 18:00, its deadlines at 18:05 / 18:40, and its receipt by 20:20 UTC", () => {
    const d = dueTimes(FED);
    expect(iso(d.snapshot)).toBe("2026-12-09T18:05:00.000Z");
    expect(iso(d.commit)).toBe("2026-12-09T18:40:00.000Z");
    expect(iso(d.receipt)).toBe("2026-12-09T20:20:00.000Z");
  });

  it("watches a release from three hours before to a day after its window", () => {
    const ids = (t: number) => watched(RECEIPT_EVENTS, t).map((e) => e.id);
    expect(ids(Date.UTC(2026, 11, 9, 14, 0))).toEqual(["trade-2026-12-08"]);
    expect(ids(Date.UTC(2026, 11, 9, 15, 0))).toEqual([]);
    expect(ids(Date.UTC(2026, 11, 9, 16, 30))).toEqual(["fed-2026-12-09"]);
    expect(ids(Date.UTC(2026, 11, 12, 12, 0))).toEqual([]);
  });
});

describe("the watchdog's verdicts", () => {
  const snap = (leadMinutes = 60) => ({ takenAt: FED.releaseAt - leadMinutes * MIN, leadMinutes, lines: [{}, {}] as never[] });
  const commit = (state: Commitment["state"], takenAt = FED.releaseAt - 60 * MIN) =>
    ({ takenAt, releaseAt: FED.releaseAt, state, signature: "SIG", sentAt: FED.releaseAt - 59 * MIN, confirmedAt: state === "confirmed" ? FED.releaseAt - 58 * MIN : null, error: null }) as Commitment;
  const states = (now: number, held: Parameters<typeof judge>[2], commitConfigured = true) =>
    Object.fromEntries(judge(FED, now, held, { commitConfigured }).map((s) => [s.step, s.state]));
  const none = { snapshot: null, commitment: null, receipt: null };

  it("waits before each due time", () => {
    expect(states(FED.releaseAt - 70 * MIN, none)).toEqual({ snapshot: "waiting", commit: "waiting", receipt: "waiting" });
  });

  it("flags a missing snapshot at T-55 and calls it missed once the window opens", () => {
    expect(states(FED.releaseAt - 50 * MIN, none).snapshot).toBe("late");
    expect(states(FED.releaseAt - 20 * MIN, none).snapshot).toBe("missed");
  });

  it("flags an unconfirmed commitment at T-20, missed at the release, and ignores one for an older snapshot", () => {
    expect(states(FED.releaseAt - 15 * MIN, { snapshot: snap(), commitment: commit("expired"), receipt: null }).commit).toBe("late");
    expect(states(FED.releaseAt, { snapshot: snap(), commitment: commit("sent"), receipt: null }).commit).toBe("missed");
    expect(states(FED.releaseAt - 15 * MIN, { snapshot: snap(), commitment: commit("confirmed", FED.releaseAt - 110 * MIN), receipt: null }).commit).toBe("late");
    expect(states(FED.releaseAt - 15 * MIN, { snapshot: snap(), commitment: commit("confirmed"), receipt: null }).commit).toBe("ok");
  });

  it("calls a commitment whose block came after the release missed, not ok", () => {
    const late = { ...commit("confirmed"), blockTime: FED.releaseAt + 20_000, confirmedAt: FED.releaseAt + 25_000 };
    expect(judge(FED, FED.releaseAt + 5 * MIN, { snapshot: snap(), commitment: late, receipt: null }, { commitConfigured: true })[1]).toMatchObject({
      state: "missed",
      detail: expect.stringMatching(/after the release/),
    });
    const onTime = { ...commit("confirmed"), blockTime: FED.releaseAt - 40_000, confirmedAt: FED.releaseAt + 25_000 };
    expect(states(FED.releaseAt + 5 * MIN, { snapshot: snap(), commitment: onTime, receipt: null }).commit).toBe("ok");
  });

  it("skips the commit step without a commit key, and the receipt without a snapshot", () => {
    expect(states(FED.releaseAt + 3 * 60 * MIN, none, false)).toEqual({ snapshot: "missed", commit: "skipped", receipt: "skipped" });
  });

  it("flags a missing receipt 20 minutes after the window", () => {
    const held = { snapshot: snap(), commitment: commit("confirmed"), receipt: null };
    expect(states(FED.releaseAt + 79 * MIN, held).receipt).toBe("waiting");
    expect(states(FED.releaseAt + 81 * MIN, held).receipt).toBe("late");
    expect(states(FED.releaseAt + 81 * MIN, { ...held, receipt: { settledAt: FED.releaseAt + 64 * MIN } as never }).receipt).toBe("ok");
  });
});

describe("ops alerts", () => {
  const env = {
    TELEGRAM_BOT_TOKEN: "t",
    BRACE_OPS_TELEGRAM_CHAT_ID: "-100",
    BRACE_OPS_WEBHOOK_URL: "https://hooks.example/x",
    RESEND_API_KEY: "r",
    ALERTS_FROM_EMAIL: "alerts@brace.example",
    BRACE_OPS_EMAIL: "ops@brace.example",
  };

  it("lists only fully configured channels, and webhooks only over https", () => {
    expect(opsChannels(env)).toEqual(["telegram", "webhook", "email"]);
    expect(opsChannels({ TELEGRAM_BOT_TOKEN: "t", BRACE_OPS_WEBHOOK_URL: "http://insecure" })).toEqual([]);
  });

  it("sends to every channel once, then dedupes for six hours", async () => {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(new URL(url).host);
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const store = memoryStore();
    const msg = { key: "fed-2026-12-09/commit", title: "late", body: "b" };
    const r1 = await sendOpsAlert(msg, { store, now: 0, env, fetch: f });
    expect(r1.sent.sort()).toEqual(["email", "telegram", "webhook"]);
    expect(calls.sort()).toEqual(["api.resend.com", "api.telegram.org", "hooks.example"]);
    expect(await sendOpsAlert(msg, { store, now: 5 * 3600_000, env, fetch: f })).toMatchObject({ deduped: true });
    expect((await sendOpsAlert(msg, { store, now: 7 * 3600_000, env, fetch: f })).sent).toHaveLength(3);
  });

  it("does not remember an alert nobody received, so the next run retries it", async () => {
    const store = memoryStore();
    const down = (async () => new Response("no", { status: 502 })) as unknown as typeof fetch;
    const msg = { key: "x/receipt", title: "t", body: "b" };
    expect((await sendOpsAlert(msg, { store, now: 0, env, fetch: down })).failed).toHaveLength(3);
    expect(await sendOpsAlert(msg, { store, now: 60_000, env, fetch: down })).toMatchObject({ deduped: false });
  });
});
