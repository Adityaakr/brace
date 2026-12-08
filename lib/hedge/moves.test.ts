import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import data from "@/docs/calibration/backtest.json";
import proofMoves from "@/docs/calibration/moves.json";
import { RELEASES } from "@/lib/backtest/releases";
import { parseWindows } from "@/lib/backtest/windows";
import { bracketLands, fedChangeAt, FED_CHANGES } from "./fed";
import { buildMoves, movesJson } from "./moves-build";
import { backtestKindOf, MOVE_UNIT, packWindow, RELEASE_MOVES, releaseHistory } from "./moves";

const ROOT = process.cwd();

describe("release moves (the compact copy of the backtest's windows)", () => {
  it("matches docs/calibration/backtest-windows.csv exactly: run `pnpm release-moves` after a backtest", () => {
    const csv = readFileSync(join(ROOT, "docs/calibration/backtest-windows.csv"), "utf8");
    const bt = data as unknown as { asOf: string; dataThrough: string; window: { minutes: number; releaseOffsetMinutes: number } };
    const built = movesJson(buildMoves(parseWindows(csv), RELEASES, { asOf: bt.asOf, dataThrough: bt.dataThrough, window: bt.window }));
    expect(readFileSync(join(ROOT, "lib/hedge/release-moves.json"), "utf8")).toBe(built);
  });

  it("stores each move relative to the window's open in 0.1 bp", () => {
    expect(packWindow(7, { open: 100, low: 98.5, high: 101.234, close: 99.9 })).toEqual([7, -1500, 1234, -100]);
    expect(packWindow(0, { open: 0, low: 0, high: 0, close: 0 })).toBeNull();
  });

  it("unpacks one market's windows of one kind, oldest first, with its quiet controls", () => {
    const h = releaseHistory("sol", "fomc")!;
    expect(h.symbol).toBe("SOL");
    expect(h.source).toBe("reference");
    expect(h.event.length).toBeGreaterThan(25);
    expect(h.event.every((w) => w.kind === "fomc" && w.low <= 0 && w.high >= 0)).toBe(true);
    expect(h.event.every((w, i) => i === 0 || w.at > h.event[i - 1]!.at)).toBe(true);
    expect(h.quiet.length).toBeGreaterThan(0);
    // One SOL Fed window checked against the CSV by hand: fomc-2024-09-18, Binance spot.
    const csv = readFileSync(join(ROOT, "docs/calibration/backtest-windows.csv"), "utf8");
    const line = csv.split("\n").find((l) => l.startsWith("reference,fomc-2024-09-18,fomc,SOL,event,"))!.split(",");
    const [open, low, high, close] = [7, 8, 9, 10].map((i) => Number(line[i]));
    const w = h.event.find((x) => x.id === "fomc-2024-09-18")!;
    expect(w.low).toBeCloseTo(low! / open! - 1, 5);
    expect(w.high).toBeCloseTo(high! / open! - 1, 5);
    expect(w.close).toBeCloseTo(close! / open! - 1, 5);
    expect(Math.abs(w.close / MOVE_UNIT - Math.round(w.close / MOVE_UNIT))).toBeLessThan(1e-6);
  });

  it("uses Binance spot where the market has a pair, else Phoenix's mark, as docs/calibration/moves.json does", () => {
    expect(RELEASE_MOVES.markets.GOLD?.source).toBe("phoenix");
    expect(RELEASE_MOVES.markets.BTC?.source).toBe("reference");
    expect(RELEASE_MOVES.markets.HYPE?.source).toBe("reference");
    // Same market, same history on /hedge and on the proof, market and event charts.
    for (const [sym, m] of Object.entries(proofMoves.markets)) expect([sym, RELEASE_MOVES.markets[sym]?.source]).toEqual([sym, m.source]);
  });

  it("returns null for a market or kind it has no windows of", () => {
    expect(releaseHistory("NOPE", "cpi")).toBeNull();
    expect(backtestKindOf("earnings")).toBeNull();
    expect(backtestKindOf("fomc-presser")).toBe("fomc");
    expect(backtestKindOf("other", "ppi-2026-12-12")).toBe("ppi");
  });
});

describe("Fed decisions (federalreserve.gov record)", () => {
  it("maps each FOMC release the backtest replays to the change announced, 0 when none", () => {
    const fomc = RELEASES.filter((r) => r.kind === "fomc");
    const changes = fomc.map((r) => fedChangeAt(r.at));
    expect(changes.every((c) => c !== null)).toBe(true);
    // Every listed change lands on exactly one replayed meeting.
    expect(changes.filter((c) => c !== 0)).toHaveLength(FED_CHANGES.length);
    const at = (id: string) => fedChangeAt(fomc.find((r) => r.id === id)!.at);
    expect(at("fomc-2023-02-01")).toBe(25);
    expect(at("fomc-2023-06-14")).toBe(0);
    expect(at("fomc-2024-09-18")).toBe(-50);
    expect(at("fomc-2025-12-10")).toBe(-25);
    expect(at("fomc-2026-09-16")).toBe(25);
    expect(at("fomc-2026-10-28")).toBe(0);
  });

  it("knows which bracket a decision lands in, from World's labels or the ticket's sentence", () => {
    expect(bracketLands("50+ bps increase", 50)).toBe(true);
    expect(bracketLands("50+ bps increase", 75)).toBe(true);
    expect(bracketLands("50+ bps increase", 25)).toBe(false);
    expect(bracketLands("25 bps increase", 25)).toBe(true);
    expect(bracketLands("25 bps increase", 50)).toBe(false);
    expect(bracketLands("No change", 0)).toBe(true);
    expect(bracketLands("No change", -25)).toBe(false);
    expect(bracketLands("50+ bps decrease", -50)).toBe(true);
    expect(bracketLands("25 bps decrease", -50)).toBe(false);
    expect(bracketLands("the Fed's decision is “50+ bps increase”", 0)).toBe(false);
    expect(bracketLands("the Fed's decision is “No change”", 0)).toBe(true);
    expect(bracketLands("the most hawkish bracket", 25)).toBeNull();
  });
});
