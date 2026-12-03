/**
 * `pnpm bench`: alert fan-out cost at 10,000 subscribers over 2,000 wallets,
 * shipped design vs the naive one (read every subscription, score every
 * subscriber, one provider call per email).
 */
import { expect, it } from "vitest";
import { memoryStore, type Store } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import type { Senders } from "./channels";
import { dispatch } from "./dispatch";
import { AK, newId, refreshIndex } from "./store";
import type { Subscription } from "./types";

const JOBS: EventDef = {
  id: "jobs-2026-12-04",
  kind: "jobs",
  title: "US jobs report",
  short: "Jobs",
  releaseAt: Date.UTC(2026, 11, 4, 13, 30),
  sourceZone: "America/New_York",
  source: { name: "BLS", url: "https://bls.gov" },
  moves: ["crypto"],
};

function counted(s: Store) {
  const c = { reads: 0, writes: 0, lists: 0 };
  const store: Store = {
    kind: s.kind,
    getJSON: (k) => (c.reads++, s.getJSON(k)),
    putJSON: (k, v) => (c.writes++, s.putJSON(k, v)),
    list: (p) => (c.lists++, s.list(p)),
  };
  return { store, c };
}

it("alerts: fan-out at 10k subscribers", async () => {
  const S = 10_000;
  const W = 2_000;
  const base = memoryStore();
  const channels = ["email", "webpush", "telegram"] as const;
  for (let i = 0; i < S; i++) {
    const channel = channels[i % 10 < 6 ? 0 : i % 10 < 9 ? 1 : 2];
    const sub: Subscription = {
      id: newId(Date.UTC(2026, 11, 1) + i),
      channel,
      target: channel === "webpush" ? { endpoint: `https://push.example/${i}`, keys: { p256dh: "k", auth: "a" } } : channel === "email" ? `u${i}@x.co` : String(i),
      wallet: `W${i % W}`,
      leads: [60, 15],
      minOdds: 0.02,
      kinds: [],
      confirmed: true,
      createdAt: 0,
    };
    await base.putJSON(AK.sub(sub.id), sub);
  }
  // Warm the index as a previous run would have.
  await refreshIndex(base);
  let riskCalls = 0;
  const providerCalls = { email: 0, webpush: 0, telegram: 0 };
  const senders: Senders = {
    email: async (m) => ((providerCalls.email += Math.ceil(m.length / 100)), { sent: m.map((x) => x.subId), failed: [], gone: [], providerCalls: Math.ceil(m.length / 100) }),
    webpush: async (m) => ((providerCalls.webpush += m.length), { sent: m.map((x) => x.subId), failed: [], gone: [], providerCalls: m.length }),
    telegram: async (m) => ((providerCalls.telegram += m.length), { sent: m.map((x) => x.subId), failed: [], gone: [], providerCalls: m.length }),
  };
  const { store, c } = counted(base);
  const heap0 = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const r = await dispatch({
    store,
    events: [JOBS],
    risk: async () => {
      riskCalls++;
      await new Promise((res) => setTimeout(res, 0));
      return [{ symbol: "SOL", side: "long", leverage: 20, withEvent: 0.094, quiet: 0.0006 }];
    },
    senders,
    baseUrl: "https://brace.example",
    now: JOBS.releaseAt - 45 * 60_000,
    concurrency: 8,
  });
  const ms = performance.now() - t0;
  const heapMb = (process.memoryUsage().heapUsed - heap0) / 1048576;
  const rows = [
    "| alert fan-out, 10,000 subs / 2,000 wallets | naive | shipped |",
    "|---|---|---|",
    `| store reads (subscriptions) | ${S + 1} (one per sub) | ${c.reads} (index + sent marker) + ${c.lists} lists |`,
    `| store writes | 1 | ${c.writes} |`,
    `| wallet risk computations (Phoenix account reads) | ${S} | ${riskCalls} |`,
    `| email provider calls (${r.sent.email} emails) | ${r.sent.email} | ${providerCalls.email} |`,
    `| push / Telegram calls | ${r.sent.webpush} / ${r.sent.telegram} | ${providerCalls.webpush} / ${providerCalls.telegram} |`,
    `| total provider calls | ${S} | ${r.providerCalls} |`,
    `| dispatch wall time (in-memory store, fake senders) | n/a | ${ms.toFixed(0)} ms |`,
    `| heap growth during dispatch | n/a | ${heapMb.toFixed(1)} MB |`,
  ];
  console.log("\n" + rows.join("\n"));
  expect(riskCalls).toBe(W);
  expect(r.sent.email + r.sent.webpush + r.sent.telegram).toBe(S);
});
