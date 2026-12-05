import { describe, expect, it } from "vitest";
import { computeLiqOdds, isolatedDistance } from "@/lib/odds";
import type { EventDef } from "@/lib/types";
import { nyTime, quietOffsetDays, RELEASE_DAYS, RELEASES } from "./releases";
import { ladderFor, maintenanceRateFor, quoteLadder, realizedVol, rng, summarize, touched, windowPath, type Bar, type ScoredQuote } from "./replay";
import { parseWindows, windowsCsv, type WindowRecord } from "./windows";

const MIN = 60_000;
const DAY = 86_400_000;

describe("releases", () => {
  it("replays 23 CPI prints, 23 jobs reports and 16 Fed decisions, oldest first", () => {
    expect(RELEASES.filter((r) => r.kind === "cpi")).toHaveLength(23);
    expect(RELEASES.filter((r) => r.kind === "jobs")).toHaveLength(23);
    expect(RELEASES.filter((r) => r.kind === "fomc")).toHaveLength(16);
    expect(RELEASES.every((r, i) => i === 0 || r.at >= RELEASES[i - 1]!.at)).toBe(true);
    expect(new Set(RELEASES.map((r) => r.id)).size).toBe(RELEASES.length);
  });

  it("puts 8:30 New York on the right UTC hour either side of DST", () => {
    expect(new Date(nyTime("2025-01-15")).toISOString()).toBe("2025-01-15T13:30:00.000Z");
    expect(new Date(nyTime("2025-03-12")).toISOString()).toBe("2025-03-12T12:30:00.000Z");
    expect(new Date(nyTime("2025-11-20")).toISOString()).toBe("2025-11-20T13:30:00.000Z");
  });

  it("keeps quiet windows on weekdays without a release", () => {
    for (const r of RELEASES) {
      const k = quietOffsetDays(r.at);
      expect(k).not.toBeNull();
      const t = r.at - k! * DAY;
      expect([0, 6]).not.toContain(new Date(t).getUTCDay());
      expect(RELEASE_DAYS.has(Math.floor(t / DAY))).toBe(false);
    }
  });
});

function bars(start: number, prices: [number, number][]): Bar[] {
  return prices.map(([l, h], i) => ({ t: start + i * MIN, o: i === 0 ? 100 : l, h, l, c: h }));
}

describe("windowPath and touched", () => {
  const start = Date.UTC(2026, 0, 9, 13, 0);
  it("reads open, extremes, coverage, spike and stale share", () => {
    const quiet = Array.from({ length: 90 }, (_, i): [number, number] => (i === 30 ? [97, 101] : [99.9, 100.1]));
    const p = windowPath(bars(start, quiet), start)!;
    expect(p.open).toBe(100);
    expect(p.close).toBe(100.1);
    expect(p.low).toBe(97);
    expect(p.high).toBe(101);
    expect(p.coverage).toBe(1);
    expect(p.spike).toBeGreaterThan(10);
    expect(p.flat).toBe(0);
  });

  it("counts missing minutes against coverage and ignores bars outside the window", () => {
    const b = bars(start - 5 * MIN, Array.from({ length: 50 }, () => [99, 101] as [number, number]));
    const p = windowPath(b, start)!;
    expect(p.coverage).toBeCloseTo(45 / 90, 5);
  });

  it("reads the same window from 15-minute bars when its edges fall on bar edges", () => {
    const one = bars(start, Array.from({ length: 90 }, (_, i): [number, number] => (i === 47 ? [96.5, 100.4] : [99.8, 100.2])));
    const fifteen: Bar[] = Array.from({ length: 6 }, (_, k) => {
      const xs = one.slice(k * 15, k * 15 + 15);
      return { t: xs[0]!.t, o: xs[0]!.o, h: Math.max(...xs.map((x) => x.h)), l: Math.min(...xs.map((x) => x.l)), c: xs.at(-1)!.c };
    });
    const a = windowPath(one, start)!;
    const b = windowPath(fifteen, start, 90, 30, 15)!;
    expect([b.open, b.low, b.high, b.close, b.coverage]).toEqual([a.open, a.low, a.high, a.close, 1]);
    expect(b.spike).toBeNull();
  });

  it("touches a long below and a short above the open", () => {
    const p = { open: 100, low: 97, high: 101 };
    expect(touched(p, "long", 0.03)).toBe(true);
    expect(touched(p, "long", 0.031)).toBe(false);
    expect(touched(p, "short", 0.01)).toBe(true);
    expect(touched(p, "short", 0.011)).toBe(false);
  });
});

describe("realizedVol", () => {
  it("annualises hourly log returns and rounds to 1%", () => {
    const r = rng(7);
    let px = 100;
    const closes = [px];
    const hourly = 0.6 / Math.sqrt(365 * 24);
    for (let i = 0; i < 24 * 30; i++) {
      // Box-Muller normal
      const z = Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());
      px *= Math.exp(hourly * z);
      closes.push(px);
    }
    const v = realizedVol(closes)!;
    expect(v).toBeGreaterThan(0.54);
    expect(v).toBeLessThan(0.66);
    expect(Math.round(v * 100)).toBe(v * 100);
  });
  it("needs two days of hours", () => {
    expect(realizedVol(Array.from({ length: 40 }, (_, i) => 100 + i))).toBeNull();
  });
});

describe("quoteLadder", () => {
  it("quotes through the live engine, whatever its version: SOL 20x isolated through a jobs report (the brief's case)", () => {
    const releaseAt = Date.UTC(2026, 0, 9, 13, 30);
    const q = quoteLadder({ symbol: "SOL", maxLeverage: 25, kind: "jobs", releaseAt, mark: 140 });
    expect(q.map((x) => x.leverage)).toEqual([...new Set(ladderFor(25))].flatMap((l) => [l, l]));
    const sol20 = q.find((x) => x.leverage === 20 && x.side === "long")!;
    expect(maintenanceRateFor(25)).toBeCloseTo(0.02, 10);
    expect(sol20.distance).toBeCloseTo(isolatedDistance("long", 1 / 20, 0.02), 10);
    // The same position quoted by computeLiqOdds directly.
    const event: EventDef = { id: "jobs", kind: "jobs", title: "jobs", short: "jobs", releaseAt, sourceZone: "America/New_York", source: { name: "test", url: "" }, moves: ["crypto"] };
    const live = computeLiqOdds(
      { id: "t:0:1:SOL", symbol: "SOL", side: "long", size: 1000 / 140, entryPrice: 140, markPrice: 140, notional: 1000, marginMode: "isolated", subaccountIndex: 1, collateral: 50, unrealizedPnl: 0, maintenanceRate: 0.02, otherMaintenanceMargin: 0, phoenixLiquidationPrice: null, leverage: 20 },
      event,
    );
    expect(sol20.withEvent).toBe(live.withEvent);
    expect(sol20.quiet).toBe(live.quiet);
    expect(sol20.withEvent).toBeGreaterThan(sol20.quiet);
  });

  it("uses a point-in-time vol only when given one", () => {
    const base = { symbol: "ETH", maxLeverage: 25, kind: "cpi" as const, releaseAt: Date.UTC(2026, 0, 13, 13, 30), mark: 3000 };
    const lo = quoteLadder({ ...base, annualVol: 0.4 }).find((x) => x.leverage === 25 && x.side === "short")!;
    const hi = quoteLadder({ ...base, annualVol: 1.2 }).find((x) => x.leverage === 25 && x.side === "short")!;
    expect(hi.quiet).toBeGreaterThan(lo.quiet);
  });
});

describe("summarize", () => {
  it("is reproducible and its intervals cover a calibrated forecaster", () => {
    const r = rng(42);
    const qs: ScoredQuote[] = [];
    for (let c = 0; c < 80; c++) for (let i = 0; i < 20; i++) {
      const p = r() * 0.3;
      qs.push({ p, hit: r() < p, cluster: `e${c}` });
    }
    const a = summarize(qs, { reps: 500, seed: 1 });
    const b = summarize(qs, { reps: 500, seed: 1 });
    expect(a).toEqual(b);
    expect(a.clusters).toBe(80);
    expect(a.ratioCi![0]).toBeLessThan(1);
    expect(a.ratioCi![1]).toBeGreaterThan(1);
    for (const bk of a.buckets.filter((x) => x.n > 50)) {
      expect(bk.ci![0]).toBeLessThanOrEqual(bk.hitRate);
      expect(bk.ci![1]).toBeGreaterThanOrEqual(bk.hitRate);
    }
  });

  it("widens intervals when quotes move together within a release", () => {
    const r = rng(3);
    const independent: ScoredQuote[] = [];
    const clustered: ScoredQuote[] = [];
    for (let c = 0; c < 60; c++) {
      const shock = r() < 0.1;
      for (let i = 0; i < 20; i++) {
        independent.push({ p: 0.1, hit: r() < 0.1, cluster: `i${c * 20 + i}` });
        clustered.push({ p: 0.1, hit: shock, cluster: `c${c}` });
      }
    }
    const w = (s: ReturnType<typeof summarize>) => s.ratioCi![1] - s.ratioCi![0];
    expect(w(summarize(clustered, { reps: 400 }))).toBeGreaterThan(2 * w(summarize(independent, { reps: 400 })));
  });

  it("handles no quotes", () => {
    const s = summarize([]);
    expect(s.n).toBe(0);
    expect(s.brier).toBeNull();
    expect(s.brierCi).toBeNull();
  });
});

describe("window dataset", () => {
  it("round-trips through CSV, paths and exclusions alike", () => {
    const release = RELEASES.find((r) => r.id === "jobs-2026-11-06")!;
    const recs: WindowRecord[] = [
      {
        source: "phoenix",
        release,
        symbol: "ETH",
        quiet: false,
        start: release.at - 30 * MIN,
        offsetDays: 0,
        path: { open: 3012.5, low: 2971.25, high: 3040, close: 3001, coverage: 1, spike: null, flat: 0 },
        vol: 0.62,
        volSource: "realized",
        rv7: 0.71,
        rv30: 0.62,
        ewma: 0.6843,
        jumpSd: 0,
        used: true,
      },
      { source: "phoenix", release, symbol: "SPY", quiet: true, start: release.at - 7 * DAY - 30 * MIN, offsetDays: 7, path: null, vol: null, volSource: "realized", rv7: null, rv30: null, ewma: null, jumpSd: 0, used: false, why: "coverage 40%, stale" },
    ];
    const back = parseWindows(windowsCsv(recs));
    expect(back[0]).toEqual(recs[0]);
    expect(back[1]).toEqual({ ...recs[1], why: "coverage 40%; stale" });
    expect(() => parseWindows("source,release\nphoenix,cpi-1999-01-01\n")).toThrow(/unknown release/);
  });
});
