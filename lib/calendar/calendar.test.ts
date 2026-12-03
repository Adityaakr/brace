import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyEarningsOverride, EARNINGS_OVERRIDES } from "@/lib/events/earnings-overrides";
import { earningsBetween } from "@/lib/events/slate";
import { catalogEntry } from "@/lib/crowd/catalog";
import { byDay, calendar, categoryCounts, nextRowFor, rowMoves, STATIC_ROWS } from "./calendar";
import { overlayConsensus, parseFf } from "./consensus";
import { claimsRows, eiaRows } from "./rules";
import { CATEGORY_ORDER } from "./types";

const NOW = Date.UTC(2026, 11, 3, 16);
const DEC = { from: Date.UTC(2026, 11, 1), to: Date.UTC(2026, 11, 31, 23, 59), now: NOW };
const PHOENIX_EARNINGS = [
  { symbol: "AVGO", name: "Broadcom", assetClass: "equities" as const, earningsDates: [{ date: "2026-12-09", time: "amc" }] },
  { symbol: "ORCL", name: "Oracle", assetClass: "equities" as const, earningsDates: [{ date: "2026-12-14", time: "amc" }] },
  // Phoenix's metadata on 2026-12-03: wrong by six days.
  { symbol: "MU", name: "Micron", assetClass: "equities" as const, earningsDates: [{ date: "2026-12-23", time: "amc" }] },
  { symbol: "NFLX", name: "Netflix", assetClass: "equities" as const, earningsDates: [{ date: "2027-01-19", time: "amc" }] },
];

describe("hand-checked December rows", () => {
  it("every row is complete, unique and sourced", () => {
    const ids = new Set<string>();
    for (const r of STATIC_ROWS) {
      expect(ids.has(r.id), r.id).toBe(false);
      ids.add(r.id);
      expect(r.id).toMatch(/^[a-z0-9-]+$/);
      expect(CATEGORY_ORDER).toContain(r.category);
      expect(r.source.url).toMatch(/^https:\/\//);
      expect(Number.isFinite(r.at)).toBe(true);
      if (r.endAt) expect(r.endAt).toBeGreaterThan(r.at);
      if (r.crowdKey) expect(catalogEntry(r.crowdKey), `${r.id} → ${r.crowdKey}`).toBeDefined();
    }
  });

  it("carries the verified central-bank dates (ET)", () => {
    const at = (id: string) => new Date(STATIC_ROWS.find((r) => r.id === id)!.at).toISOString();
    expect(at("fed-2026-12-09")).toBe("2026-12-09T19:00:00.000Z");
    expect(at("boe-2026-12-17")).toBe("2026-12-17T12:00:00.000Z");
    expect(at("ecb-2026-12-17")).toBe("2026-12-17T13:15:00.000Z");
    expect(at("cpi-2026-12-10")).toBe("2026-12-10T13:30:00.000Z");
    expect(at("pce-2026-12-23")).toBe("2026-12-23T13:30:00.000Z");
    expect(at("expiry-deribit-2026-12-25")).toBe("2026-12-25T08:00:00.000Z");
    expect(STATIC_ROWS.find((r) => r.id === "boj-2026-12-18")!.timeKnown).toBe(false);
  });

  it("liq-odds slate ids match, so calendar rows link to event pages", () => {
    for (const id of ["jobs-2026-12-04", "fed-2026-12-09", "cpi-2026-12-10"]) expect(STATIC_ROWS.find((r) => r.id === id)?.eventId).toBe(id);
  });
});

describe("earnings overrides", () => {
  it("MU: Micron's Dec 17 replaces Phoenix's Dec 23; next quarter's date is untouched", () => {
    expect(EARNINGS_OVERRIDES.MU.date).toBe("2026-12-17");
    expect(applyEarningsOverride("MU", [{ date: "2026-12-23", time: "amc" }])[0]).toMatchObject({ date: "2026-12-17", time: "amc" });
    expect(applyEarningsOverride("MU", [{ date: "2027-03-25", time: "amc" }])[0]).toEqual({ date: "2027-03-25", time: "amc" });
    expect(applyEarningsOverride("AVGO", [{ date: "2026-12-09", time: "amc" }])).toEqual([{ date: "2026-12-09", time: "amc" }]);
  });

  it("the liq-odds slate and the calendar both use the corrected date", () => {
    const slate = earningsBetween(PHOENIX_EARNINGS, DEC.from, DEC.to);
    const mu = slate.find((e) => e.symbol === "MU")!;
    expect(mu.id).toBe("earnings-mu-2026-12-17");
    expect(new Date(mu.releaseAt).toISOString()).toBe("2026-12-17T21:05:00.000Z");
    expect(mu.note).toContain("Phoenix's metadata says 2026-12-23");
    expect(mu.source.name).toBe("Micron investor relations");
    const rows = calendar({ ...DEC, markets: PHOENIX_EARNINGS });
    const earnings = rows.filter((r) => r.category === "earnings").map((r) => r.id);
    expect(earnings).toEqual(["earnings-avgo-2026-12-09", "earnings-orcl-2026-12-14", "earnings-mu-2026-12-17"]);
    expect(rows.find((r) => r.id === "earnings-mu-2026-12-17")!.moves.symbols).toEqual(["MU", "SOXL", "QQQ"]);
    expect(rows.find((r) => r.id === "earnings-avgo-2026-12-09")!.crowdKey).toBe("avgo-eps");
  });
});

describe("rules", () => {
  it("EIA: every December Wednesday at 10:30 ET; holiday weeks move to Thursday noon", () => {
    expect(eiaRows(DEC.from, DEC.to).map((r) => new Date(r.at).toISOString())).toEqual([
      "2026-12-02T15:30:00.000Z",
      "2026-12-09T15:30:00.000Z",
      "2026-12-16T15:30:00.000Z",
      "2026-12-23T15:30:00.000Z",
      "2026-12-30T15:30:00.000Z",
    ]);
    const jan = eiaRows(Date.UTC(2027, 0, 18), Date.UTC(2027, 0, 23));
    expect(jan.map((r) => r.id)).toEqual(["eia-2027-01-21"]);
    expect(new Date(jan[0].at).toISOString()).toBe("2027-01-21T17:00:00.000Z");
  });

  it("claims: Thursdays 8:30 ET, Christmas Eve moves to Wednesday Dec 23", () => {
    const ids = claimsRows(DEC.from, DEC.to).map((r) => r.id);
    expect(ids).toEqual(["claims-2026-12-03", "claims-2026-12-10", "claims-2026-12-17", "claims-2026-12-23", "claims-2026-12-31"]);
  });
});

describe("calendar query", () => {
  const rows = calendar({ ...DEC, markets: PHOENIX_EARNINGS });

  it("December has 50+ rows across every category, oldest first", () => {
    expect(rows.length).toBeGreaterThanOrEqual(50);
    expect(categoryCounts(rows).map((c) => c.category)).toEqual(CATEGORY_ORDER);
    expect(rows.map((r) => r.at)).toEqual([...rows.map((r) => r.at)].sort((a, b) => a - b));
  });

  it("filters by category, impact and the markets a row moves", () => {
    const rates = calendar({ ...DEC, categories: ["rates"] });
    expect(rates.every((r) => r.category === "rates")).toBe(true);
    const high = calendar({ ...DEC, minImpact: "high" });
    expect(high.every((r) => r.impact === "high")).toBe(true);
    const gbp = calendar({ ...DEC, symbols: ["GBPUSD"], minImpact: "high" }).map((r) => r.id);
    expect(gbp).toContain("boe-2026-12-17");
    expect(gbp).not.toContain("ecb-2026-12-17");
    const pump = calendar({ ...DEC, symbols: ["PUMP"], categories: ["crypto"] }).map((r) => r.id);
    expect(pump).toEqual(["unlock-pump-2026-12-11"]);
  });

  it("rowMoves resolves classes through the symbol's asset class", () => {
    const fed = rows.find((r) => r.id === "fed-2026-12-09")!;
    expect(rowMoves(fed, "SOL")).toBe(true);
    expect(rowMoves(fed, "USDJPY")).toBe(true);
    const boj = rows.find((r) => r.id === "boj-2026-12-18")!;
    expect(rowMoves(boj, "USDJPY")).toBe(true);
    expect(rowMoves(boj, "SOL")).toBe(false);
  });

  it("nextRowFor: the next event that moves a market", () => {
    expect(nextRowFor("USDJPY", rows, NOW)!.id).toBe("jobs-2026-12-04");
    expect(nextRowFor("USDJPY", rows, Date.UTC(2026, 11, 17, 14), "high")!.id).toBe("boj-2026-12-18");
    expect(nextRowFor("MU", rows, Date.UTC(2026, 11, 11), "high")!.id).toBe("earnings-mu-2026-12-17");
  });

  it("reaches past December through the liq-odds slate (Fed into 2028)", () => {
    const later = calendar({ from: Date.UTC(2027, 0, 1), to: Date.UTC(2027, 1, 1), now: NOW }).map((r) => r.id);
    expect(later).toEqual(expect.arrayContaining(["jobs-2027-01-08", "cpi-2027-01-13", "fed-2027-01-27"]));
  });

  it("groups by ET day: an 8:15pm ET Thursday kickoff stays on Thursday", () => {
    const days = byDay(rows);
    expect(days.find((d) => d.day === "2026-12-03")!.rows.map((r) => r.id)).toContain("nfl-week-13-2026");
    expect(days.find((d) => d.day === "2026-12-17")!.rows.map((r) => r.id)).toEqual(
      expect.arrayContaining(["boe-2026-12-17", "ecb-2026-12-17", "earnings-mu-2026-12-17", "boj-2026-12-18"]),
    );
  });
});

describe("consensus overlay (Forex Factory, recorded 2026-12-03)", () => {
  const ff = parseFf(JSON.parse(readFileSync(new URL("./__fixtures__/ff-thisweek.json", import.meta.url), "utf8")));
  it("fills this week's forecast and prior on matching rows only", () => {
    const rows = overlayConsensus(calendar(DEC), ff);
    expect(rows.find((r) => r.id === "jobs-2026-12-04")).toMatchObject({ consensus: "92K", prior: "165K" });
    expect(rows.find((r) => r.id === "cpi-2026-12-10")!.consensus).toBeUndefined();
    expect(parseFf([{ title: "x", country: "USD", date: "not a date" }])).toEqual([]);
  });
});
