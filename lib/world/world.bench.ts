import { expect, it } from "vitest";
import type { Who } from "@/lib/markets/service";
import { measure, report } from "@/lib/perf/bench";
import { FED_EVENT, ORDER, ORDERBOOK, worldMock } from "./__fixtures__/world";
import { WorldClient } from "./client";
import { worldConfig } from "./config";
import { worldCover } from "./cover";
import { bracketOptions, defaultBracket, sizeCover } from "./hedge";
import { parseEvent } from "./parse";

const IN_OK: Who = { ipCountry: "IN", attestedCountry: "IN" };
const NOW = Date.UTC(2026, 11, 7, 12, 0);

async function timeAsync(name: string, fn: () => Promise<unknown>, calls: number) {
  for (let i = 0; i < 20; i++) await fn();
  const s: number[] = [];
  for (let i = 0; i < calls; i++) {
    const t0 = performance.now();
    await fn();
    s.push(performance.now() - t0);
  }
  s.sort((a, b) => a - b);
  return { name, calls, meanMs: s.reduce((a, b) => a + b, 0) / calls, p50Ms: s[Math.floor(calls / 2)]!, p99Ms: s[Math.min(calls - 1, Math.floor(calls * 0.99))]!, heapDeltaKb: 0 };
}

it("World benchmarks", async () => {
  const ev = parseEvent(FED_EVENT);
  const routes: [RegExp, number, unknown][] = [
    [/\/api\/v1\/event\/WXFEDTARGET-26DEC\?/, 200, FED_EVENT],
    [/\/orderbook$/, 200, ORDERBOOK(4000)],
    [/\/order\?/, 200, ORDER(0.55, 25, null)],
  ];
  // A fresh client per call: no TTL cache, so each quote parses the event, book and order.
  const cold = () => new WorldClient({ config: worldConfig({ WORLD_API_KEY: "k" }), fetchImpl: worldMock(routes).fetch, sleep: async () => {} });
  const warm = cold();
  const results = [
    measure("parseEvent (WXFEDTARGET-26DEC, 5 brackets)", () => parseEvent(FED_EVENT), { calls: 20_000 }),
    measure("defaultBracket + bracketOptions + sizeCover", () => [defaultBracket(ev.markets, "long"), bracketOptions(ev.markets), sizeCover(250, 0.022, 4000)], { calls: 50_000 }),
    await timeAsync("worldCover hedge quote, cold client (3 mocked World calls)", () => worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, IN_OK, cold(), { now: NOW }), 2_000),
    await timeAsync("worldCover hedge quote, warm client (event + book cached)", () => worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, IN_OK, warm, { now: NOW }), 2_000),
    await timeAsync("worldCover without a key (refusal, no network)", () => worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, IN_OK, new WorldClient({ config: worldConfig({}) }), { now: NOW }), 5_000),
  ];
  console.log("\n" + report(results));
  expect(results[2]!.p50Ms).toBeLessThan(20);
});
