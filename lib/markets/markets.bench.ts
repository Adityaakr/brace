/**
 * `pnpm bench`: CPU, memory and IO of the markets layer, with the naive
 * design measured next to the shipped one. Numbers go to docs/PERF.md.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { mockFetch } from "./__fixtures__/mock-fetch";
import { walkAsks } from "./book";
import { parseMarketsList, parseSingleEvent } from "./kalshi/parse";
import { KalshiProvider, toLadder } from "./kalshi/provider";
import { Meter } from "./metrics";
import { quote } from "./quote";
import type { QuoteRequest } from "./types";

const fx = (f: string) => readFileSync(new URL(`./__fixtures__/kalshi/${f}`, import.meta.url), "utf8");

/** A full 300-strike hourly SOL event ($0.25 apart), built from the recorded 32-strike slice. */
function hourly300(): string {
  const d = JSON.parse(fx("sold-26dec0410.json"));
  const proto = d.event.markets[0];
  const markets = Array.from({ length: 300 }, (_, i) => {
    const k = 27.4999 + i * 0.25;
    return { ...proto, ticker: `KXSOLD-26DEC0410-T${k.toFixed(4)}`, floor_strike: k, status: "active" };
  });
  return JSON.stringify({ event: { ...d.event, markets }, markets: [] });
}

const NOW = Date.UTC(2026, 11, 3, 14, 0);
const FED = { id: "fed", kind: "fomc" as const, releaseAt: Date.UTC(2026, 11, 9, 19, 0) };
const JOBS = { id: "jobs", kind: "jobs" as const, releaseAt: Date.UTC(2026, 11, 4, 13, 30) };
const req = (event: QuoteRequest["event"]): QuoteRequest => ({
  position: { id: "p", symbol: "SOL", side: "long", size: 152.67, markPrice: 65.5 },
  liquidationPrice: 63.5,
  event,
});

it("markets: CPU and memory", () => {
  const full = hourly300();
  const parsedFull = parseSingleEvent(JSON.parse(full));
  const trimmed = toLadder("SOL", { ...parsedFull, markets: parsedFull.markets.filter((m) => Math.abs((m.strike.floor ?? 0) - 65) / 65 <= 0.25) }, NOW);
  const book = Array.from({ length: 20 }, (_, i) => ({ price: 0.05 + i * 0.01, size: 50 + i * 10 }));
  const results = [
    measure(`parse full hourly ladder event (300 strikes, ${(full.length / 1024).toFixed(0)} KB)`, () => parseSingleEvent(JSON.parse(full)), { calls: 50 }),
    measure("parse not-yet-trading probe (status=open, 27 B)", () => parseMarketsList(JSON.parse('{"markets":[],"cursor":""}')), { calls: 5000 }),
    measure("toLadder on trimmed band (monotone curve + implied sd)", () => toLadder("SOL", { ...parsedFull, markets: trimmed.points.map((p) => p.contract) }, NOW), { calls: 2000 }),
    measure("walkAsks, 20-level book, 600 contracts", () => walkAsks(book, { contracts: 600 }), { calls: 20000 }),
  ];
  console.log("\n" + report(results));
  // Retained cache size: raw body vs normalised full vs normalised band.
  const kb = (x: unknown) => (JSON.stringify(x).length / 1024).toFixed(0);
  console.log(
    `\ncache entry for one hourly ladder: raw body ${(full.length / 1024).toFixed(0)} KB; normalised all strikes ${kb(parsedFull.markets)} KB; normalised ±25% band ${kb(trimmed.points.map((p) => p.contract))} KB (${trimmed.points.length} strikes)`,
  );
  expect(results[3]!.p50Ms).toBeLessThan(0.05);
});

it("markets: upstream calls per quote (recorded fixtures)", async () => {
  const rows: string[] = ["| case | upstream calls | cache hits | bytes |", "|---|---|---|---|"];
  // Event lookup: calendar-guessed ticker vs listing the series.
  {
    const mf = mockFetch();
    const k = new KalshiProvider({ fetchImpl: mf.fetch, now: () => NOW });
    const m = new Meter();
    await k.eventContracts(FED, m);
    rows.push(`| Fed board: guessed ticker (shipped) | ${m.upstreamCalls} | ${m.cacheHits} | ${(m.bytes / 1024).toFixed(1)} KB |`);
    const mf2 = mockFetch();
    mf2.override(/\/events\/KXFEDDECISION-26DEC\b/, 404, "{}");
    const fed = JSON.parse(fx("fed-26dec.json"));
    // A realistic series listing: 16 open meetings × 5 outcomes.
    const listing = Array.from({ length: 16 }, (_, i) => fed.event.markets.map((x: Record<string, string>) => ({ ...x, event_ticker: `KXFEDDECISION-X${i}`, close_time: "2028-01-01T00:00:00Z" }))).flat();
    listing.push(...fed.event.markets);
    mf2.override(/\/markets\?series_ticker=KXFEDDECISION/, 200, JSON.stringify({ markets: listing, cursor: "" }));
    const k2 = new KalshiProvider({ fetchImpl: mf2.fetch, now: () => NOW });
    const m2 = new Meter();
    await k2.eventContracts(FED, m2);
    rows.push(`| Fed board: guess misses → one series listing (fallback) | ${m2.upstreamCalls} | ${m2.cacheHits} | ${(m2.bytes / 1024).toFixed(1)} KB |`);
    rows.push(`| Fed board: naive list events then fetch each (N+1) | ${1 + 17} | 0 | ~${((9 * 17) + 2).toFixed(0)} KB |`);
  }
  // Full quote, all kinds, cold then warm.
  for (const [name, ev] of [["Fed", FED], ["jobs", JOBS]] as const) {
    const mf = mockFetch();
    const k = new KalshiProvider({ fetchImpl: mf.fetch, now: () => NOW });
    const cold = new Meter();
    await quote(req(ev), [k], { meter: cold, now: NOW });
    const warm = new Meter();
    await quote(req(ev), [k], { meter: warm, now: NOW });
    rows.push(`| quote all kinds, ${name}, cold | ${cold.upstreamCalls} | ${cold.cacheHits} | ${(cold.bytes / 1024).toFixed(1)} KB |`);
    rows.push(`| quote all kinds, ${name}, warm (within TTL) | ${warm.upstreamCalls} | ${warm.cacheHits} | ${(warm.bytes / 1024).toFixed(1)} KB |`);
  }
  // Concurrency: 50 visitors quoting the same position at once.
  {
    const mf = mockFetch();
    const k = new KalshiProvider({ fetchImpl: mf.fetch, now: () => NOW });
    await Promise.all(Array.from({ length: 50 }, () => quote(req(FED), [k], { now: NOW })));
    rows.push(`| 50 concurrent identical quotes (coalesced) | ${mf.calls.length} | n/a | n/a |`);
  }
  console.log("\n" + rows.join("\n"));
});
