import { describe, expect, it } from "vitest";
import { findEvent, MACRO_EVENTS } from "@/lib/events";
import { memoryStore } from "@/lib/receipts/store";
import type { Address } from "@/lib/types";
import markets from "./__fixtures__/markets.json";
import fz from "./__fixtures__/state-FZws.json";
import j7 from "./__fixtures__/state-J7cQ.json";
import { parseMarkets } from "./markets";
import { parseTraderState } from "./trader";
import { getVenueRisk, largestBooks, refreshVenueRisk, scanVenue, VENUE_FRESH_MS, VENUE_KEY, VENUE_LOCK_KEY, venueRiskFrom, type ScanDeps } from "./venue";

const M = parseMarkets(markets as never);
const ACCOUNTS = [
  { authority: "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH" as Address, account: parseTraderState(j7 as never, M, { fetchedAt: 0 }) },
  { authority: "FZwsGWhVYabuCb6bNusAG7xhTd8w5dpzpw2AFLNzGPKH" as Address, account: parseTraderState(fz as never, M, { fetchedAt: 0 }) },
];
const JOBS = findEvent(MACRO_EVENTS, "jobs-2026-12-04")!;
const NOW = Date.UTC(2026, 11, 4, 2);

function deps(over: Partial<ScanDeps> = {}): ScanDeps {
  const byAuth = new Map(ACCOUNTS.map((a) => [a.authority, a.account]));
  return {
    discover: async () => ({ authorities: [...byAuth.keys(), "Bad1111111111111111111111111111111111111111" as Address], slot: 1 }),
    fetchAccount: async (a) => {
      const acc = byAuth.get(a);
      if (!acc) throw new Error("HTTP 429");
      return acc;
    },
    events: () => [JOBS],
    concurrency: 2,
    ...over,
  };
}

describe("venue risk", () => {
  it("aggregates every position through an event", () => {
    const [r] = venueRiskFrom(ACCOUNTS, [JOBS]);
    const positions = ACCOUNTS.flatMap((a) => a.account.positions).filter((p) => p.notional > 0);
    expect(r!.event.id).toBe("jobs-2026-12-04");
    expect(r!.board.positions).toBe(positions.length);
    expect(r!.board.oiUsd).toBeCloseTo(positions.reduce((s, p) => s + p.notional, 0), 0);
    expect(r!.board.expectedLiqUsd).toBeGreaterThanOrEqual(0);
    expect(r!.board.bands.reduce((s, b) => s + b.oiUsd, 0)).toBeCloseTo(r!.board.oiUsd, 0);
  });

  it("scans with partial failures and records coverage", async () => {
    const r = await scanVenue(NOW, deps());
    expect(r.coverage).toMatchObject({ authorities: 3, fetched: 2, failed: 1, withPositions: 2 });
    expect(r.errors[0]).toContain("HTTP 429");
    expect(r.events).toHaveLength(1);
    expect(r.largest?.map((b) => b.authority).sort()).toEqual(ACCOUNTS.map((a) => a.authority).sort());
  });

  it("keeps the largest books by open notional, largest first", () => {
    const books = largestBooks(ACCOUNTS);
    expect(books.length).toBe(2);
    expect(books[0]!.notionalUsd).toBeGreaterThanOrEqual(books[1]!.notionalUsd);
    for (const b of books) {
      const acc = ACCOUNTS.find((a) => a.authority === b.authority)!.account;
      expect(b.positions).toBe(acc.positions.filter((p) => p.notional > 0).length);
      expect(b.notionalUsd).toBe(Math.round(acc.positions.reduce((s, p) => s + Math.max(0, p.notional), 0)));
    }
    expect(largestBooks(ACCOUNTS, 1)).toHaveLength(1);
  });

  it("stores scans, reports staleness, and never runs two scans at once", async () => {
    const store = memoryStore();
    expect(await getVenueRisk(store, NOW)).toMatchObject({ risk: null, refreshDue: true });
    let calls = 0;
    const slow = deps({
      discover: async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 20));
        return { authorities: ACCOUNTS.map((a) => a.authority), slot: 1 };
      },
    });
    const [a, b] = await Promise.all([refreshVenueRisk(store, NOW, slow), refreshVenueRisk(store, NOW + 1, slow)]);
    expect(calls).toBe(1); // same instance: one shared run
    expect(a).toBe(b);
    const stored = await store.getJSON<{ scannedAt: number }>(VENUE_KEY);
    expect(stored?.scannedAt).toBe(NOW);
    const fresh = await getVenueRisk(store, NOW + 60_000);
    expect(fresh.risk?.scannedAt).toBe(NOW);
    expect(fresh.refreshDue).toBe(false);
    const old = await getVenueRisk(store, NOW + VENUE_FRESH_MS + 10 * 60_000);
    expect(old.refreshDue).toBe(true);
  });

  it("defers to a live lock held by another instance, and takes over a dead one", async () => {
    const store = memoryStore();
    let calls = 0;
    const counted = deps({ discover: async () => (calls++, { authorities: [], slot: null }) });
    await store.putJSON(VENUE_LOCK_KEY, { startedAt: NOW - 60_000, token: "other" });
    expect(await refreshVenueRisk(store, NOW, counted)).toBeNull();
    expect(calls).toBe(0);
    await store.putJSON(VENUE_LOCK_KEY, { startedAt: NOW - 30 * 60_000, token: "dead" });
    expect(await refreshVenueRisk(store, NOW, counted)).not.toBeNull();
    expect(calls).toBe(1);
  });
});
