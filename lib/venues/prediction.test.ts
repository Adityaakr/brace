import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/jupiter-prediction-positions.json";
import { calendarKindFor, parsePredictionPositions, PredictionSource } from "./prediction";

const W = "2cSGx9YmigEyNvdwvX65cw4VvzUoMSAq2znL1t2ngsiJ";
const AT = Date.UTC(2026, 11, 3, 16);
const respond = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("Jupiter prediction positions (recorded Dec 3 2026)", () => {
  it("converts micro-USD and splits open from closed", () => {
    const ps = parsePredictionPositions(fixture);
    expect(ps).toHaveLength(10);
    const navi = ps.find((p) => p.marketTitle === "Natus Vincere")!;
    expect(navi).toMatchObject({ side: "yes", provider: "polymarket", status: "open", avgPrice: 0.409999, mark: 0.41, contracts: 232.39, payoutUsd: 232.39, isLive: true, category: "esports" });
    expect(navi.costUsd).toBeCloseTo(95.28, 2);
    expect(navi.url).toBe("https://jup.ag/prediction/POLY-1497875");
    const closed = ps.filter((p) => p.status === "closed");
    expect(closed).toHaveLength(4);
    expect(closed.every((p) => p.mark === null && p.valueUsd === null)).toBe(true);
    expect(ps.every((p) => p.calendarKind === null)).toBe(true);
  });

  it("ties macro events to the Brace calendar", () => {
    expect(calendarKindFor(["economics", "fed-rates", "fomc"], "Fed Decision in December?")).toBe("fomc");
    expect(calendarKindFor([], "December CPI above 0.3%?")).toBe("cpi");
    expect(calendarKindFor(["economics"], "Jobs report: payrolls above 100K?")).toBe("jobs");
    expect(calendarKindFor(["esports"], "Natus Vincere vs 1win")).toBeNull();
  });

  it("sums open value, caches 15 s, and reports a geo block without throwing", async () => {
    let calls = 0;
    const src = new PredictionSource({ fetchImpl: (async () => (calls++, new Response(JSON.stringify(fixture), { status: 200 }))) as unknown as typeof fetch, now: () => AT });
    const s = await src.positions(W);
    expect(s.openValueUsd).toBeCloseTo(95.2799 + 42.4684 + 252.07767 + 137.59597 + 32.10948 + 15.825, 3);
    await src.positions(W);
    expect(calls).toBe(1);

    const blocked = await new PredictionSource({ fetchImpl: respond(403, { error: "unavailable in your region" }), now: () => AT }).positions(W);
    expect(blocked).toMatchObject({ geoBlocked: true, positions: [] });
    const empty = await new PredictionSource({ fetchImpl: respond(200, { data: [], pagination: { start: 0, end: 0, total: 0, hasNext: false }, summary: { activePositionsCount: 0 } }), now: () => AT }).positions(W);
    expect(empty).toMatchObject({ positions: [], openValueUsd: 0 });
    expect(empty.error).toBeUndefined();
  });
});
