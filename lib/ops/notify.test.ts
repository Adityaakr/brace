import { describe, expect, it } from "vitest";
import { memoryStore } from "@/lib/receipts/store";
import { notifyOps, opsConfigured } from "./notify";

const ENV = { BRACE_OPS_TELEGRAM_CHAT_ID: "-100", TELEGRAM_BOT_TOKEN: "t", BRACE_OPS_WEBHOOK_URL: "https://hooks.example/x" };

function fakeFetch(ok = true) {
  const calls: { url: string; body: string }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? "") });
    return new Response("{}", { status: ok ? 200 : 500 });
  }) as typeof fetch;
  return { f, calls };
}

describe("operator failure alerts", () => {
  it("knows which channels are configured", () => {
    expect(opsConfigured({})).toEqual([]);
    expect(opsConfigured({ BRACE_OPS_EMAIL: "a@b.co" })).toEqual([]);
    expect(opsConfigured({ ...ENV, BRACE_OPS_EMAIL: "a@b.co", RESEND_API_KEY: "k", ALERTS_FROM_EMAIL: "f@b.co" })).toEqual(["telegram", "email", "webhook"]);
  });

  it("logs only when nothing is configured", async () => {
    const { f, calls } = fakeFetch();
    expect(await notifyOps({ key: "k", title: "T", body: "B" }, { env: {}, fetchImpl: f })).toEqual({ sent: [], skipped: "unconfigured" });
    expect(calls).toEqual([]);
  });

  it("sends once per key per quiet period", async () => {
    const store = memoryStore();
    const { f, calls } = fakeFetch();
    const a = await notifyOps({ key: "receipt:fed:snapshot", title: "Receipt failed", body: "snapshot step" }, { store, env: ENV, fetchImpl: f, now: 1000 });
    expect(a.sent.sort()).toEqual(["telegram", "webhook"]);
    expect(calls.map((c) => c.url)).toEqual(["https://api.telegram.org/bott/sendMessage", "https://hooks.example/x"]);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ chat_id: "-100" });
    const b = await notifyOps({ key: "receipt:fed:snapshot", title: "Receipt failed", body: "again" }, { store, env: ENV, fetchImpl: f, now: 2000 });
    expect(b.skipped).toBe("duplicate");
    expect(calls).toHaveLength(2);
    const c = await notifyOps({ key: "receipt:fed:snapshot", title: "Receipt failed", body: "later" }, { store, env: ENV, fetchImpl: f, now: 1000 + 7 * 3600_000 });
    expect(c.sent).toHaveLength(2);
  });

  it("tries again next time when every channel failed", async () => {
    const store = memoryStore();
    const bad = fakeFetch(false);
    expect((await notifyOps({ key: "x", title: "T", body: "B" }, { store, env: ENV, fetchImpl: bad.f, now: 1 })).sent).toEqual([]);
    const good = fakeFetch();
    expect((await notifyOps({ key: "x", title: "T", body: "B" }, { store, env: ENV, fetchImpl: good.f, now: 2 })).sent).toHaveLength(2);
  });
});
