import { describe, expect, it } from "vitest";
import { calendar, type CalendarRow, type Impact } from "@/lib/calendar";
import { EVENT_TYPES, IMPACT_RANK, andList, etDayKey, eventTypeOf, movesSummary, weekDays } from "./week";

const row = (id: string, at: number, impact: Impact = "high", kind: CalendarRow["kind"] = "cpi"): CalendarRow => ({
  id,
  kind,
  category: "inflation",
  title: id,
  short: id,
  at,
  timeKnown: true,
  impact,
  moves: { classes: ["crypto"], symbols: [] },
  source: { name: "test", url: "https://example.com" },
  verified: "official",
});

describe("event types", () => {
  it("maps every calendar kind to at most one type", () => {
    const seen = new Set<string>();
    for (const t of EVENT_TYPES) for (const k of t.kinds) {
      expect(seen.has(k), k).toBe(false);
      seen.add(k);
    }
    expect(eventTypeOf("fomc")).toBe("central-banks");
    expect(eventTypeOf("unlock")).toBe("unlocks");
    expect(eventTypeOf("auction")).toBeNull();
  });

  it("states each type's peak impact as the calendar itself rates it", () => {
    const now = Date.UTC(2026, 11, 4, 12);
    const rows = calendar({ now, from: now - 60 * 86_400_000, to: now + 120 * 86_400_000 });
    for (const t of EVENT_TYPES) {
      // Earnings rows come from live Phoenix markets, not the static calendar; the calendar rates them high by rule.
      if (t.id === "earnings") continue;
      const mine = rows.filter((r) => t.kinds.includes(r.kind));
      expect(mine.length, t.id).toBeGreaterThan(0);
      const peak = mine.reduce<Impact>((p, r) => (IMPACT_RANK[r.impact] > IMPACT_RANK[p] ? r.impact : p), "low");
      expect(t.peak, t.id).toBe(peak);
    }
  });
});

describe("weekDays", () => {
  const now = Date.UTC(2026, 11, 4, 15); // Fri Dec 4, 10:00 ET

  it("lays out seven New York days from today", () => {
    const days = weekDays([], now);
    expect(days.map((d) => d.key)).toEqual(["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
    expect(days.map((d) => d.dow).join()).toBe("Fri,Sat,Sun,Mon,Tue,Wed,Thu");
    expect(days[0]!.today).toBe(true);
    expect(days.slice(1).some((d) => d.today)).toBe(false);
    expect(days.every((d) => d.peak === null && d.rows.length === 0)).toBe(true);
  });

  it("files a late-evening release under its New York day, not its UTC day", () => {
    // 02:30 UTC Saturday is 21:30 ET Friday.
    const days = weekDays([row("late", Date.UTC(2026, 11, 5, 2, 30))], now);
    expect(days[0]!.rows.map((r) => r.id)).toEqual(["late"]);
    expect(days[1]!.rows).toEqual([]);
  });

  it("sorts each day by time and keeps its peak impact", () => {
    const at = Date.UTC(2026, 11, 9, 19);
    const days = weekDays([row("fed", at, "high", "fomc"), row("early", at - 3_600_000, "medium"), row("same", at, "low")], now);
    const wed = days.find((d) => d.key === "2026-12-09")!;
    expect(wed.rows.map((r) => r.id)).toEqual(["early", "fed", "same"]);
    expect(wed.peak).toBe("high");
  });

  it("drops rows outside the window", () => {
    const days = weekDays([row("past", now - 2 * 86_400_000), row("far", now + 9 * 86_400_000)], now);
    expect(days.flatMap((d) => d.rows)).toEqual([]);
  });

  it("neither skips nor repeats a day across a daylight-saving change", () => {
    // US clocks go back on Sunday Nov 1 2026; start late Saturday ET.
    const sat = Date.UTC(2026, 10, 1, 3, 30); // Sat Oct 31, 23:30 EDT
    expect(etDayKey(sat)).toBe("2026-10-31");
    const keys = weekDays([], sat).map((d) => d.key);
    expect(keys).toEqual(["2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"]);
  });
});

describe("movesSummary", () => {
  const mk = (symbol: string, assetClass: "crypto" | "equities" | "fx", oiUsd: number) => ({ symbol, assetClass, oiUsd });
  const markets = [mk("BTC", "crypto", 9), mk("SOL", "crypto", 5), mk("EURUSD", "fx", 20), mk("NVDA", "equities", 3), mk("AVGO", "equities", 2), mk("QQQ", "equities", 4), mk("SOXL", "equities", 1)];

  it("names whole classes, not their biggest tickers", () => {
    const r = { ...row("jobs", 0), moves: { classes: ["crypto", "equities", "fx"] as const, symbols: [] } } as unknown as CalendarRow;
    const m = movesSummary(r, markets);
    expect(m).toMatchObject({ count: 7, text: "crypto, stocks and FX" });
    expect(m.named).toEqual([]);
  });

  it("names single markets by open interest, at most three, then counts the rest", () => {
    const r = { ...row("avgo", 0), moves: { classes: [], symbols: ["AVGO", "QQQ", "SOXL", "NVDA"] } } as CalendarRow;
    const m = movesSummary(r, markets);
    expect(m.count).toBe(4);
    expect(m.named.map((x) => x.symbol)).toEqual(["QQQ", "NVDA", "AVGO"]);
    expect(m.text).toBe("QQQ, NVDA, AVGO and 1 more");
  });

  it("mixes a class with a market outside it, and skips markets Phoenix does not list", () => {
    const r = { ...row("mix", 0), moves: { classes: ["crypto"], symbols: ["EURUSD", "BTC", "GONE"] } } as CalendarRow;
    expect(movesSummary(r, markets)).toMatchObject({ count: 3, text: "crypto and EURUSD" });
    expect(movesSummary({ ...r, moves: { classes: [], symbols: ["GONE"] } }, markets)).toMatchObject({ count: 0, text: "" });
  });

  it("joins words in plain English", () => {
    expect([andList([]), andList(["a"]), andList(["a", "b"]), andList(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
  });
});
