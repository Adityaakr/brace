import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStore, type Store } from "@/lib/receipts/store";
import { flushUsage, noteQuotes, noteSignature, noteWalletView, resetUsageForTests, usageHash, usageWeek, type UsageShard } from "./usage";

const NOW = Date.parse("2026-12-05T15:00:00Z");
const DAY = 86_400_000;
const WALLET = "stnkwFt5Ao6Kq9QqfuLchMHJDxBSD6sqeJfiqM3aAKr";
const SIG = "5".repeat(88);
const SIG2 = "4".repeat(87);

function shard(day: string, instance: string, over: Partial<UsageShard> = {}): UsageShard {
  return { v: 1, day, instance, updatedAt: NOW, walletViews: 0, quotes: 0, wallets: [], phoenix: [], world: [], ...over };
}

describe("usage counters", () => {
  let store: Store;
  beforeEach(() => {
    store = memoryStore();
    resetUsageForTests(store, "inst-a");
  });
  afterEach(() => resetUsageForTests(null));

  it("counts views, quotes and distinct signatures, and stores only digests", async () => {
    noteWalletView(WALLET, 3, NOW);
    noteWalletView(WALLET, 2, NOW + 1);
    noteQuotes(1, NOW + 2);
    noteSignature("phoenix", SIG, NOW + 3);
    noteSignature("phoenix", SIG, NOW + 4); // the same order reported twice
    noteSignature("world", SIG2, NOW + 5);
    noteSignature("world", "not-a-signature", NOW + 6);
    await flushUsage(NOW + 7);

    const keys = await store.list("usage/");
    expect(keys).toEqual(["usage/2026-12-05/inst-a.json"]);
    const raw = JSON.stringify(await store.getJSON(keys[0]!));
    expect(raw).not.toContain(WALLET);
    expect(raw).not.toContain(SIG);
    expect(raw).toContain(usageHash("wallet", WALLET));

    resetUsageForTests(store, "inst-b"); // a reader with nothing unwritten
    const w = await usageWeek(NOW + 8);
    expect(w).toMatchObject({ wallets: 1, walletViews: 2, quotes: 6, phoenixOrders: 1, worldHedges: 1, days: 7, from: "2026-11-29", to: "2026-12-05", shards: 1 });
    expect(w.byDay.at(-1)).toMatchObject({ day: "2026-12-05", wallets: 1, quotes: 6 });
  });

  it("sums instances and days, unions distinct wallets, and leaves out shards older than the week", async () => {
    const h = usageHash("wallet", WALLET);
    const h2 = usageHash("wallet", "other");
    await store.putJSON("usage/2026-12-05/x.json", shard("2026-12-05", "x", { walletViews: 4, quotes: 10, wallets: [h], phoenix: ["p1"] }));
    await store.putJSON("usage/2026-12-05/y.json", shard("2026-12-05", "y", { walletViews: 1, quotes: 2, wallets: [h, h2], phoenix: ["p1", "p2"] }));
    await store.putJSON("usage/2026-12-01/x.json", shard("2026-12-01", "x", { walletViews: 2, quotes: 5, wallets: [h], world: ["w1"] }));
    await store.putJSON("usage/2026-11-28/x.json", shard("2026-11-28", "x", { walletViews: 99, quotes: 99, wallets: ["old"] }));
    const w = await usageWeek(NOW);
    expect(w).toMatchObject({ wallets: 2, walletViews: 7, quotes: 17, phoenixOrders: 2, worldHedges: 1, shards: 3 });
    expect(w.byDay.find((d) => d.day === "2026-12-01")).toMatchObject({ wallets: 1, walletViews: 2, worldHedges: 1 });
    expect(w.byDay.find((d) => d.day === "2026-12-05")).toMatchObject({ wallets: 2, walletViews: 5, phoenixOrders: 2 });
  });

  it("reads its own unwritten counts in place of its stored shard, never twice", async () => {
    noteWalletView(WALLET, 2, NOW);
    await flushUsage(NOW);
    noteWalletView(WALLET, 2, NOW + 1_000); // within the minute: not written yet
    const w = await usageWeek(NOW + 2_000);
    expect(w).toMatchObject({ walletViews: 2, quotes: 4, shards: 1 });
  });

  it("writes what the window held back once the window ends, without another request", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      noteWalletView(WALLET, 1, NOW); // written at once
      noteWalletView(WALLET, 5, NOW + 1_000); // inside the 10 s window: a trailing write
      noteQuotes(2, NOW + 2_000); // same window: no second trailing write
      await vi.advanceTimersByTimeAsync(0);
      expect(await store.getJSON<UsageShard>("usage/2026-12-05/inst-a.json")).toMatchObject({ walletViews: 1, quotes: 1 });
      await vi.advanceTimersByTimeAsync(9_000);
      expect(await store.getJSON<UsageShard>("usage/2026-12-05/inst-a.json")).toMatchObject({ walletViews: 2, quotes: 8 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts a new shard at midnight UTC and writes what the old day had not", async () => {
    noteWalletView(WALLET, 1, NOW);
    noteWalletView(WALLET, 1, NOW + 1_000); // unwritten when the day turns
    noteWalletView(WALLET, 1, NOW + DAY);
    await flushUsage(NOW + DAY);
    await new Promise((r) => setTimeout(r, 0));
    expect(await store.list("usage/")).toEqual(["usage/2026-12-05/inst-a.json", "usage/2026-12-06/inst-a.json"]);
    expect(await store.getJSON<UsageShard>("usage/2026-12-05/inst-a.json")).toMatchObject({ walletViews: 2, quotes: 2 });
  });
});
