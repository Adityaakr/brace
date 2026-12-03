import { beforeEach, describe, expect, it } from "vitest";
import { mockFetch, type MockFetch } from "./__fixtures__/mock-fetch";
import { walkAsks } from "./book";
import { KalshiProvider } from "./kalshi/provider";
import { Meter } from "./metrics";
import { pickAdverse, quote, ticketId } from "./quote";
import type { Contract, QuoteRequest } from "./types";
import { WorldProvider } from "./world/provider";

const NOW = Date.UTC(2026, 11, 3, 14, 0);
const FED = { id: "fomc-2026-12-09", kind: "fomc" as const, releaseAt: Date.UTC(2026, 11, 9, 19, 0) };
const JOBS = { id: "jobs-2026-12-04", kind: "jobs" as const, releaseAt: Date.UTC(2026, 11, 4, 13, 30) };

// A $10,000 SOL long at 20x: C/N = 1/20, m = 2% → liquidation 3.06% below the mark.
const MARK = 65.5;
const SIZE = 10_000 / MARK;
const LIQ = MARK * (1 - 0.0306);

const longReq = (event: QuoteRequest["event"] = FED, extra: Partial<QuoteRequest> = {}): QuoteRequest => ({
  position: { id: "w:0:0:SOL", symbol: "SOL", side: "long", size: SIZE, markPrice: MARK },
  liquidationPrice: LIQ,
  event,
  ...extra,
});

describe("walkAsks", () => {
  const asks = [
    { price: 0.05, size: 100 },
    { price: 0.06, size: 100 },
    { price: 0.2, size: 1000 },
  ];
  it("fills best first up to the target", () => {
    const f = walkAsks(asks, { contracts: 150 });
    expect(f.contracts).toBe(150);
    expect(f.premium).toBe(8);
    expect(f.worstPrice).toBe(0.06);
    expect(f.levels).toBe(2);
  });
  it("stops at the budget and the price cap", () => {
    expect(walkAsks(asks, { contracts: 1000, budget: 5 }).contracts).toBe(100);
    expect(walkAsks(asks, { contracts: 1000, maxPrice: 0.06 }).contracts).toBe(200);
  });
  it("buys whole contracts only", () => {
    expect(walkAsks(asks, { contracts: 10.2 }).contracts).toBe(11);
    expect(walkAsks(asks, { contracts: 100, budget: 0.07 }).contracts).toBe(1);
  });
});

describe("pickAdverse", () => {
  const c = (ticker: string, bid: number, ask: number, floor: number | null = null): Contract => ({
    venue: "kalshi",
    ticker,
    eventTicker: "E",
    seriesTicker: "S",
    title: "",
    yesLabel: ticker,
    noLabel: `not ${ticker}`,
    yesBid: bid,
    yesAsk: ask,
    yesAskSize: 1,
    noBid: 1 - ask,
    noAsk: 1 - bid,
    lastPrice: 0,
    volume: 0,
    openInterest: 0,
    openTime: 0,
    closeTime: 0,
    status: "active",
    strike: floor === null ? { type: "custom", floor: null, cap: null } : { type: "greater", floor, cap: null },
    url: "",
  });
  const fed = [c("C26", 0, 0.01), c("C25", 0, 0.01), c("H0", 0.01, 0.02), c("H25", 0.94, 0.95), c("H26", 0.04, 0.05)];
  it("longs hedge the hawkish surprise, shorts the dovish one", () => {
    expect(pickAdverse("categorical", fed, "long")?.contract.ticker).toBe("H26");
    expect(pickAdverse("categorical", fed, "short")?.contract.ticker).toBe("H0");
  });
  const ladder = [c("T3.5", 0.9, 0.92, 3.5), c("T3.6", 0.66, 0.68, 3.6), c("T3.7", 0.26, 0.28, 3.7), c("T3.8", 0.03, 0.05, 3.8)];
  it("ladders: YES on a hot surprise for longs, NO on a cold one for shorts", () => {
    expect(pickAdverse("ladder", ladder, "long")).toMatchObject({ side: "yes", contract: { ticker: "T3.7" } });
    expect(pickAdverse("ladder", ladder, "short")).toMatchObject({ side: "no", contract: { ticker: "T3.5" } });
  });
});

describe("quote engine (Kalshi fixtures)", () => {
  let mf: MockFetch;
  let kalshi: KalshiProvider;
  beforeEach(() => {
    mf = mockFetch();
    kalshi = new KalshiProvider({ fetchImpl: mf.fetch, now: () => NOW });
  });

  it("quotes a Fed hedge sized to the loss at liquidation, from the real H26 book", async () => {
    const meter = new Meter();
    const { tickets } = await quote(longReq(FED, { kinds: ["hedge"] }), [kalshi], { meter, now: NOW });
    const t = tickets[0];
    expect(t.kind).toBe("hedge");
    expect(t.legs[0].marketTicker).toBe("KXFEDDECISION-26DEC-H26");
    expect(t.legs[0].side).toBe("yes");
    expect(t.lossAtLiq).toBeCloseTo(306, 0);
    const n = Math.ceil(t.lossAtLiq);
    expect(t.legs[0].contracts).toBe(n);
    expect(t.fill).toBe("full");
    // n contracts at 5c; fee ceil_to_cent(0.07 × n × 0.05 × 0.95).
    expect(t.legs[0].premium).toBeCloseTo(n * 0.05, 2);
    expect(t.legs[0].fee).toBe(Math.ceil(0.07 * n * 0.05 * 0.95 * 100) / 100);
    expect(t.cost).toBeCloseTo(t.legs[0].premium + t.legs[0].fee, 2);
    expect(t.keepIfRight).toBe(-t.cost);
    expect(t.worstCase).toBeCloseTo(-(t.lossAtLiq + t.cost), 2);
    expect(t.coveredLoss).toBe(-t.cost);
    expect(t.expiresAt - t.quotedAt).toBe(15_000);
    expect(t.caveats.join(" ")).toMatch(/not the price/);
    // Two calls: the event and the orderbook.
    expect(meter.upstreamCalls).toBe(2);
  });

  it("quotes a floor ladder between the mark and the liquidation price", async () => {
    const { tickets } = await quote(longReq(JOBS, { kinds: ["floor"] }), [kalshi], { now: NOW });
    const t = tickets[0];
    expect(t.kind).toBe("floor");
    expect(t.legs.length).toBeGreaterThan(0);
    for (const l of t.legs) {
      expect(l.side).toBe("no");
      expect(l.marketTicker).toMatch(/^KXSOLD-26DEC0417-T/);
    }
    expect(t.maxPayout).toBeGreaterThan(0);
    expect(t.maxPayout).toBeLessThanOrEqual(t.lossAtLiq + 1);
    expect(t.caveats[0]).toMatch(/price at expiry/);
  });

  it("quotes touch cover only when a strike sits between liquidation and the mark", async () => {
    // Dec fixture lists Below $70/$65/$60...: at mark 65.5 with liq 63.5 no strike is in (63.5, 65.5).
    const r1 = await quote(longReq(JOBS, { kinds: ["touch"] }), [kalshi], { now: NOW });
    expect(r1.tickets).toHaveLength(0);
    expect(r1.skipped[0].kind).toBe("touch");
    // "Below $65" already traded (bid 99c) so it is no cover; at mark 62, liq 58.5, "Below $60" qualifies.
    const r2 = await quote(
      {
        position: { id: "p", symbol: "SOL-PERP", side: "long", size: 100, markPrice: 62 },
        liquidationPrice: 58.5,
        event: JOBS,
        kinds: ["touch"],
      },
      [kalshi],
      { now: NOW },
    );
    expect(r2.tickets[0]?.legs[0].marketTicker).toMatch(/KXSOLMINMON-SOL-26DEC31-6000$/);
    expect(r2.tickets[0]?.legs[0].contracts).toBe(350);
    const r3 = await quote(
      {
        position: { id: "p", symbol: "SOL", side: "long", size: 100, markPrice: 67 },
        liquidationPrice: 61.5,
        event: JOBS,
        kinds: ["touch"],
      },
      [kalshi],
      { now: NOW },
    );
    expect(r3.tickets).toHaveLength(0);
  });

  it("caps spend at the budget and reports a partial fill", async () => {
    const { tickets } = await quote(longReq(FED, { kinds: ["hedge"], budget: 5 }), [kalshi], { now: NOW });
    expect(tickets[0].fill).toBe("partial");
    expect(tickets[0].legs[0].premium).toBeLessThanOrEqual(5);
    expect(tickets[0].caveats.join(" ")).toMatch(/only had/);
  });

  it("refuses positions with no adverse liquidation level", async () => {
    const r = await quote({ ...longReq(FED), liquidationPrice: MARK * 1.1 }, [kalshi], { now: NOW });
    expect(r.tickets).toHaveLength(0);
    expect(mf.calls).toHaveLength(0);
  });

  it("keeps quoting other kinds when one venue read fails", async () => {
    mf.override(/\/events\/KXFEDDECISION/, 500, "{}");
    const r = await quote(longReq(FED, { kinds: ["hedge", "touch"] }), [kalshi], { now: NOW });
    expect(r.skipped.find((s) => s.kind === "hedge")?.reason).toMatch(/kalshi/);
  });

  it("gives stable ids that ignore size", () => {
    const legs = [{ venue: "kalshi" as const, marketTicker: "M", side: "yes" as const }];
    expect(ticketId("hedge", legs)).toBe(ticketId("hedge", [{ ...legs[0] }]));
    expect(ticketId("hedge", legs)).not.toBe(ticketId("floor", legs));
  });
});

describe("World in fixture mode", () => {
  it("quotes an up/down window over the release but reports fixture state", async () => {
    const world = new WorldProvider({ enabled: true, now: () => JOBS.releaseAt - 3_600_000 });
    expect(world.status().state).toBe("fixture");
    const r = await quote(longReq(JOBS, { kinds: ["window"] }), [world], { now: NOW });
    const t = r.tickets[0];
    expect(t.kind).toBe("window");
    expect(t.venue).toBe("world");
    expect(t.legs[0].side).toBe("no");
    expect(t.impliedPayoutOdds).toBeGreaterThan(0.4);
  });
  it("is disabled by default and lists nothing", async () => {
    const world = new WorldProvider();
    expect(world.status().state).toBe("disabled");
    expect(await world.eventContracts(FED)).toBeNull();
  });
});
