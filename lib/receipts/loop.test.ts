import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { Account, EventDef, LiqOdds, Position } from "@/lib/types";

import type { EventReceipt, EventSnapshot } from "./model";
import type { CandleBar } from "./realized";
import { receiptForWallet } from "./receipt";
import { buildBoard, shortWallet } from "./snapshot";
import { KEYS, memoryStore } from "./store";
import { phaseOf, shouldSnapshot, tick, type TickDeps } from "./tick";

const bars = (s: string) =>
  (
    JSON.parse(readFileSync(fileURLToPath(new URL(`./__fixtures__/candles-${s}-20261110.json`, import.meta.url)), "utf8")) as {
      bars: CandleBar[];
    }
  ).bars;

const RELEASE = Date.UTC(2026, 10, 10, 13, 30);
const CPI: EventDef = {
  id: "cpi-2026-11-10",
  kind: "cpi",
  title: "October CPI",
  short: "CPI",
  releaseAt: RELEASE,
  sourceZone: "America/New_York",
  source: { name: "BLS", url: "https://www.bls.gov/schedule/news_release/cpi.htm" },
  moves: ["crypto"],
};

const MIN = 60_000;

function pos(authority: string, symbol: string, side: "long" | "short", lev: number, mark: number, notional: number): Position {
  return {
    id: `${authority}:0:0:${symbol}`,
    symbol,
    side,
    size: notional / mark,
    entryPrice: mark,
    markPrice: mark,
    notional,
    marginMode: "isolated",
    subaccountIndex: 1,
    collateral: notional / lev,
    unrealizedPnl: 0,
    maintenanceRate: 0.02,
    otherMaintenanceMargin: 0,
    phoenixLiquidationPrice: null,
    leverage: lev,
  };
}

// SOL marks ~84.7 before the print, BTC ~74,350.
const BOOK: Record<string, Position[]> = {
  WalletAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: [pos("WalletAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "SOL", "long", 20, 84.7, 10_000)],
  WalletBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: [
    pos("WalletBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", "SOL", "long", 5, 84.7, 2_000),
    pos("WalletBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", "BTC", "short", 25, 74_350, 50_000),
  ],
};

/** Stand-in for lib/odds: distance from the brief's formula, odds by leverage. */
function quote(p: Position, _a: Account, e: EventDef): LiqOdds {
  const m = 0.02;
  const d = p.side === "long" ? 1 - (1 - 1 / p.leverage) / (1 - m) : (1 + 1 / p.leverage) / (1 + m) - 1;
  const liq = p.side === "long" ? p.markPrice * (1 - d) : p.markPrice * (1 + d);
  const withEvent = p.leverage >= 20 ? 0.3 : 0.001;
  return {
    positionId: p.id,
    eventId: e.id,
    distance: d,
    liquidationPrice: liq,
    withEvent,
    quiet: withEvent / 50,
    multiple: 50,
    inputs: { annualVol: 0.7, jumpSd: 0.018, windowMinutes: 90, releaseOffsetMinutes: 30, method: "closed-form", volSource: "config" },
    crossMarginLabel: null,
  };
}

function deps(now: { t: number }): TickDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    store: memoryStore(),
    now: () => now.t,
    events: () => [CPI],
    discover: async () => ({ traderAccounts: 3, authorities: Object.keys(BOOK), slot: 1 }),
    fetchAccount: async (a) => {
      calls.push(`account ${a}`);
      return { authority: a, slot: 1, fetchedAt: now.t, positions: BOOK[a] ?? [], cross: null, totalEquity: 0, empty: false };
    },
    quote,
    fetchCandles: async (s, from, to) => {
      calls.push(`candles ${s}`);
      return bars(s).filter((b) => b.time >= from && b.time < to);
    },
  };
}

describe("phases", () => {
  it("walks early → snapshot → window → settle", () => {
    expect(phaseOf(CPI, RELEASE - 3 * 60 * MIN)).toBe("early");
    expect(phaseOf(CPI, RELEASE - 60 * MIN)).toBe("snapshot");
    expect(phaseOf(CPI, RELEASE - 30 * MIN)).toBe("window");
    expect(phaseOf(CPI, RELEASE + 62 * MIN)).toBe("window");
    expect(phaseOf(CPI, RELEASE + 64 * MIN)).toBe("settle");
  });

  it("refreshes an early snapshot once T-65 is reached, but not a timely one", () => {
    expect(shouldSnapshot(CPI, RELEASE - 100 * MIN, null)).toBe(true);
    expect(shouldSnapshot(CPI, RELEASE - 80 * MIN, { leadMinutes: 100 })).toBe(false);
    expect(shouldSnapshot(CPI, RELEASE - 62 * MIN, { leadMinutes: 100 })).toBe(true);
    expect(shouldSnapshot(CPI, RELEASE - 40 * MIN, { leadMinutes: 62 })).toBe(false);
    expect(shouldSnapshot(CPI, RELEASE - 20 * MIN, null)).toBe(false);
    // An early forced snapshot (23 h lead) is replaced on the first in-span tick, even at T-90.
    expect(shouldSnapshot(CPI, RELEASE - 90 * MIN, { leadMinutes: 23 * 60 })).toBe(true);
    expect(shouldSnapshot(CPI, RELEASE - 90 * MIN, { leadMinutes: 90 })).toBe(false);
  });
});

describe("the calibration loop on the Nov 10 CPI print", () => {
  it("snapshots at T-60, settles after the window, and is idempotent", async () => {
    const now = { t: RELEASE - 60 * MIN };
    const d = deps(now);

    const a1 = await tick(now.t, d);
    expect(a1).toMatchObject([{ action: "snapshot", positions: 3, leadMinutes: 60 }]);
    const snap = (await d.store.getJSON<EventSnapshot>(KEYS.snapshot(CPI.id)))!;
    expect(snap.board.atRiskUsd).toBe(60_000);
    expect(snap.board.atRiskTraders).toBe(2);
    expect(snap.board.top[0]!.wallet).toBe(shortWallet("WalletBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"));
    expect(snap.window).toEqual({ start: RELEASE - 30 * MIN, end: RELEASE + 60 * MIN });

    // A second trigger in the same span does nothing.
    expect(await tick(now.t + 5 * MIN, d)).toEqual([]);
    // Nothing happens during the window.
    now.t = RELEASE + 10 * MIN;
    expect(await tick(now.t, d)).toEqual([]);

    now.t = RELEASE + 70 * MIN;
    const a2 = await tick(now.t, d);
    expect(a2.map((a) => a.action)).toEqual(["receipt", "calibration"]);
    const r = (await d.store.getJSON<EventReceipt>(KEYS.receipt(CPI.id)))!;
    // SOL fell ~2.1% after the print: the 20x long (3.06% away) survived, as did the 5x.
    const sol20 = r.lines.find((l) => l.symbol === "SOL" && l.leverage === 20)!;
    expect(sol20.touched).toBe(false);
    expect(sol20.maxAdverseMove).toBeGreaterThan(0.015);
    expect(r.summary.positions).toBe(3);
    expect(r.summary.expectedTouches).toBeCloseTo(0.601, 6);
    expect(r.paths.SOL!.coverage).toBe(1);

    // Settling again is a no-op; the tally covers one event.
    expect(await tick(now.t + MIN, d)).toEqual([]);
    const cal = await d.store.getJSON<{ events: unknown[]; overall: { n: number } }>(KEYS.calibration());
    expect(cal!.events).toHaveLength(1);
    expect(cal!.overall.n).toBe(3);

    const mine = receiptForWallet(r, "WalletAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    expect(mine.lines).toHaveLength(1);
    expect(Object.keys(mine.paths)).toEqual(["SOL"]);
  });

  it("falls back to the last snapshot's wallets when discovery fails", async () => {
    const now = { t: RELEASE - 60 * MIN };
    const d = deps(now);
    await tick(now.t, d);
    const other: EventDef = { ...CPI, id: "cpi-later", releaseAt: RELEASE + 24 * 60 * MIN };
    now.t = other.releaseAt - 60 * MIN;
    const d2 = { ...d, events: () => [other], discover: async () => Promise.reject(new Error("rpc down")) };
    const a = await tick(now.t, d2);
    expect(a).toMatchObject([{ action: "snapshot", positions: 3 }]);
    const s = (await d.store.getJSON<EventSnapshot>(KEYS.snapshot(other.id)))!;
    expect(s.coverage.source).toBe("previous-snapshot");
    expect(s.errors[0]).toMatch(/rpc down/);
  });

  it("isolates a failing wallet and a failing symbol", async () => {
    const now = { t: RELEASE - 60 * MIN };
    const d = deps(now);
    d.fetchAccount = async (a) => {
      if (a.startsWith("WalletA")) throw new Error("timeout");
      return { authority: a, slot: 1, fetchedAt: 0, positions: BOOK[a] ?? [], cross: null, totalEquity: 0, empty: false };
    };
    await tick(now.t, d);
    const s = (await d.store.getJSON<EventSnapshot>(KEYS.snapshot(CPI.id)))!;
    expect(s.coverage).toMatchObject({ authorities: 2, failed: 1, fetched: 1 });
    now.t = RELEASE + 70 * MIN;
    d.fetchCandles = async (sym) => {
      if (sym === "BTC") throw new Error("503");
      return bars(sym);
    };
    await tick(now.t, d);
    const r = (await d.store.getJSON<EventReceipt>(KEYS.receipt(CPI.id)))!;
    expect(r.lines.map((l) => l.symbol)).toEqual(["SOL"]);
    expect(r.errors[0]).toMatch(/BTC/);
  });
});

describe("buildBoard", () => {
  it("is empty-safe", () => {
    const b = buildBoard([]);
    expect(b).toMatchObject({ traders: 0, positions: 0, oiUsd: 0, atRiskUsd: 0 });
    expect(b.bands).toHaveLength(6);
  });
});
