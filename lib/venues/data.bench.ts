/**
 * Data-layer bench (brace-data): upstream calls, cache hits and bytes per page
 * read, and parse/query CPU, all from recorded fixtures. `pnpm bench`.
 */
import { expect, it } from "vitest";
import { calendar } from "@/lib/calendar";
import { Crowd } from "@/lib/crowd";
import { crowdMock, RECORDED_AT } from "@/lib/crowd/__fixtures__/mock";
import { Meter, resetCounters, snapshot } from "@/lib/markets/metrics";
import { measure, report } from "@/lib/perf/bench";
import { lastPrints, reaction } from "@/lib/reactions";
import type { Account } from "@/lib/types";
import bulletAccount from "./__fixtures__/bullet-account.json";
import predictionFixture from "./__fixtures__/jupiter-prediction-positions.json";
import jupPositions from "./__fixtures__/jupiter-perps-positions.json";
import pacAccount from "./__fixtures__/pacifica-account.json";
import pacPositions from "./__fixtures__/pacifica-positions.json";
import pacPrices from "./__fixtures__/pacifica-prices.json";
import { parseBullet, parseJupiterPerps, VenueService } from "./index";
import { parsePredictionPositions, PredictionSource } from "./prediction";

const noSleep = async () => {};
const AT = RECORDED_AT;
const routes: [RegExp, number, unknown][] = [
  [/perps-api\.jup\.ag/, 200, jupPositions],
  [/pacifica\.fi.*positions/, 200, pacPositions],
  [/pacifica\.fi.*account/, 200, pacAccount],
  [/pacifica\.fi.*prices/, 200, pacPrices],
  // No BULK account for this wallet: the 404 is remembered for 60 s.
  [/bulk\.trade/, 404, { error: { code: "ACCOUNT_NOT_FOUND" } }],
  [/bullet\.xyz/, 200, bulletAccount],
  [/api\.jup\.ag\/prediction/, 200, predictionFixture],
];
const fetchImpl = (async (input: RequestInfo | URL) => {
  const hit = routes.find(([re]) => re.test(String(input)))!;
  return new Response(JSON.stringify(hit[2]), { status: hit[1] });
}) as typeof fetch;
const phoenix = async (): Promise<Account> => ({ authority: "w", slot: 1, fetchedAt: AT, positions: [], cross: null, totalEquity: 0, empty: true });

it("data layer: calls per page read and parse cost", async () => {
  resetCounters();
  const rows: string[] = ["| Read | Upstream calls | Cache hits | Bytes |", "|---|---|---|---|"];
  const row = (name: string, m: { upstreamCalls: number; cacheHits: number; bytes?: number }) =>
    rows.push(`| ${name} | ${m.upstreamCalls} | ${m.cacheHits} | ${m.bytes === undefined ? "n/a" : `${(m.bytes / 1024).toFixed(1)} KB`} |`);

  // Odds board, Polymarket + Hyperliquid (Kalshi off).
  const mock = crowdMock();
  const crowd = new Crowd({ env: { KALSHI_PUBLIC_DISPLAY: "0" }, fetchImpl: mock.fetch, now: () => AT, sleep: noSleep, resolveEvent: () => null });
  const cold = await crowd.board();
  row("Odds board, cold (30 questions, 9 topics)", cold.cost);
  const warm = await crowd.board();
  row("Odds board, warm (within 60 s)", warm.cost);

  // My risk across five venues.
  const svc = new VenueService({ fetchImpl, now: () => AT, sleep: noSleep, phoenix });
  for (const label of ["cold", "warm"]) {
    const m = new Meter();
    await svc.portfolio("w", { meter: m, venues: ["jupiter-perps", "pacifica", "bulk", "bullet"] });
    row(`My risk, 4 non-Phoenix venues, ${label}`, { ...m.summary(), bytes: m.bytes });
  }
  const concurrent = new VenueService({ fetchImpl, now: () => AT, sleep: noSleep, phoenix });
  const mc = new Meter();
  await Promise.all(Array.from({ length: 20 }, () => concurrent.portfolio("w", { meter: mc, venues: ["jupiter-perps", "pacifica", "bulk", "bullet"] })));
  row("My risk, 20 concurrent identical reads", mc.summary());

  const pred = new PredictionSource({ fetchImpl, now: () => AT });
  for (const label of ["cold", "warm"]) {
    const m = new Meter();
    await pred.positions("w", m);
    row(`Prediction positions, ${label}`, { ...m.summary(), bytes: m.bytes });
  }
  console.log("\n" + rows.join("\n"));
  const hosts = snapshot();
  console.log("\nhit rate by host: " + Object.entries(hosts).map(([h, c]) => `${h} ${(c.hitRate * 100).toFixed(0)}%`).join(", "));

  const results = [
    measure("calendar(): Dec 1 – Mar 1, all categories", () => calendar({ from: Date.UTC(2026, 11, 1), to: Date.UTC(2027, 2, 1) }), { calls: 500 }),
    measure("calendar(): one symbol, high impact", () => calendar({ from: Date.UTC(2026, 11, 1), to: Date.UTC(2027, 2, 1), symbols: ["SOL"], minImpact: "high" }), { calls: 500 }),
    measure("reaction() + lastPrints()", () => (reaction("cpi", "SOL"), lastPrints("cpi", "SOL")), { calls: 20000 }),
    measure("parseJupiterPerps (2 positions)", () => parseJupiterPerps(jupPositions, "w"), { calls: 20000 }),
    measure("parseBullet (3 positions)", () => parseBullet(bulletAccount, "w"), { calls: 20000 }),
    measure("parsePredictionPositions (10 positions)", () => parsePredictionPositions(predictionFixture), { calls: 20000 }),
  ];
  console.log("\n" + report(results));
  expect(warm.cost.upstreamCalls).toBe(0);
  expect(results[0]!.p50Ms).toBeLessThan(20);
});
