import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import fixture from "@/lib/trade/__fixtures__/build/phoenix/v1_trader_state_DtsRq1Qcouov1dziTu96YUmNn1tJytWVVFHdXZJfcGW3.json";
import snapshot from "@/lib/trade/__fixtures__/build/phoenix/v1_exchange_snapshot.json";
import { isolatedDistance } from "@/lib/odds/distance";
import type { RawTraderState } from "@/lib/phoenix/api";
import { parseTerminalAccount, ticksToUsd, type MarketSpec } from "./account";
import { groupSteps, shapeBook } from "./book";
import { barFromFrame, barsFromApi, logicalOf } from "./candles";
import { createFeed } from "./feed";
import { compactUsd, fundingPct, priceDecimals, relTime, signedPct, tickDecimals, toNextHour } from "./format";
import { fetchHistory, parseCollateral, parseFills, parseFunding } from "./history";
import { mergeTape, parsePrints, parseStats, type Tick } from "./market";
import { bandOf, eventsFor, oddsByEvent, type RiskEvent } from "./risk";
import { slice } from "./store";
import { lotStep, previewTicket, roundLots, triggerErrors } from "./ticket";

type RawM = (typeof snapshot)["markets"][number];
function specOf(m: RawM): MarketSpec {
  const tiers = m.leverageTiers.map((t) => ({
    maxLeverage: t.maxLeverage,
    maxSizeBase: Number(t.maxSizeBaseLots) / 10 ** m.baseLotsDecimals,
    initialMarginRate: 1 / t.maxLeverage,
  }));
  return {
    symbol: m.symbol,
    baseLotsDecimals: m.baseLotsDecimals,
    tickSize: m.tickSize,
    tiers,
    maintenanceFactor: m.riskFactors.maintenanceBps / 10_000,
    takerFee: m.takerFee,
    makerFee: m.makerFee,
    maxLeverage: tiers[0]!.maxLeverage,
    isolatedOnly: m.isolatedOnly,
  };
}
const specs = new Map(snapshot.markets.map((m) => [m.symbol, specOf(m)]));
const ZEC = specs.get("ZEC")!;

describe("trader state", () => {
  const acct = parseTerminalAccount(fixture as unknown as RawTraderState, specs, 1_000);

  it("reads capabilities, cross margin and isolated positions", () => {
    expect(acct.state).toBe("cold");
    expect(acct.equity).toBeCloseTo(42.272904, 6);
    expect(acct.account.positions.map((p) => `${p.symbol}:${p.subaccountIndex}`).sort()).toEqual(["CBRS:2", "PLTR:3", "ZEC:1"]);
    expect(acct.fetchedAt).toBe(1_000);
  });

  it("prices resting orders from ticks and keeps cancel refs", () => {
    const o = acct.orders.find((x) => x.symbol === "CBRS")!;
    expect(o).toMatchObject({ subaccountIndex: 2, side: "buy", price: 68, priceInTicks: "6800", orderSequenceNumber: "18446744073709156709" });
    expect(o.size).toBeCloseTo(7.553, 6);
  });

  it("reads conditional TP triggers as USD prices", () => {
    expect(acct.triggers["ZEC:1"]?.takeProfit).toBeCloseTo(590, 6);
    expect(ticksToUsd(6800, specs.get("CBRS")!)).toBeCloseTo(68, 9);
  });

  it("reports a missing account when Phoenix has no subaccounts", () => {
    const empty = parseTerminalAccount({ authority: "x", snapshot: { subaccounts: [] } } as unknown as RawTraderState, specs);
    expect(empty.state).toBe("missing");
    expect(empty.orders).toEqual([]);
  });
});

describe("order ticket", () => {
  const base = { side: "long" as const, mode: "isolated" as const, leverage: 5, orderType: "market" as const, price: null, mark: 400, size: 1.234 };

  it("rounds to lots and matches the isolated liquidation formula", () => {
    expect(lotStep(ZEC)).toBe(0.01);
    expect(roundLots(1.239, ZEC)).toBe(1.23);
    const pv = previewTicket(base, ZEC, null, "ZEC");
    expect(pv.size).toBe(1.23);
    expect(pv.notional).toBeCloseTo(492, 9);
    expect(pv.margin).toBeCloseTo(98.4, 9);
    const d = isolatedDistance("long", 1 / 5, pv.maintenanceRate);
    expect(pv.distance).toBeCloseTo(d, 9);
    expect(pv.liq).toBeCloseTo(400 * (1 - d), 6);
    expect(pv.errors).toEqual([]);
  });

  it("refuses leverage above the market's tier", () => {
    expect(previewTicket({ ...base, leverage: 50 }, ZEC, null, "ZEC").errors.join(" ")).toMatch(/up to 10x/);
  });

  it("checks cross margin against what is available and merges the open position", () => {
    const acct = { equity: 100, available: 50, maintenanceMargin: 10, existing: { side: "long" as const, size: 1, maintenanceRate: 0.05 } };
    const big = previewTicket({ ...base, mode: "cross", size: 2 }, ZEC, acct, "ZEC");
    expect(big.errors.join(" ")).toMatch(/available/);
    const flat = previewTicket({ ...base, mode: "cross", side: "short", size: 1, reduceOnly: true }, ZEC, acct, "ZEC");
    expect(flat.position).toBeNull();
    expect(flat.errors).toEqual([]);
    const add = previewTicket({ ...base, mode: "cross", size: 0.1 }, ZEC, acct, "ZEC");
    expect(add.position?.size).toBeCloseTo(1.1, 9);
  });

  it("rejects post-only limits that would cross and far-off prices", () => {
    expect(previewTicket({ ...base, orderType: "limit", price: 405, postOnly: true }, ZEC, null, "ZEC").errors.join(" ")).toMatch(/Post-only/);
    expect(previewTicket({ ...base, orderType: "limit", price: 900 }, ZEC, null, "ZEC").errors.join(" ")).toMatch(/50%/);
    expect(previewTicket({ ...base, orderType: "limit", price: null }, ZEC, null, "ZEC").errors.join(" ")).toMatch(/limit price/);
  });

  it("validates TP/SL sides and stops beyond liquidation", () => {
    expect(triggerErrors("long", 100, 110, 95, 90)).toEqual([]);
    expect(triggerErrors("long", 100, 90, null, null)[0]).toMatch(/above/);
    expect(triggerErrors("short", 100, null, 120, 110)[0]).toMatch(/past your liquidation/);
  });
});

describe("book shaping", () => {
  it("groups into buckets with cumulative depth", () => {
    const book = {
      bids: [
        [100.04, 1],
        [100.01, 2],
        [99.95, 3],
      ] as [number, number][],
      asks: [
        [100.06, 1],
        [100.09, 1],
        [100.2, 5],
      ] as [number, number][],
    };
    const s = shapeBook(book, 0.1, 5);
    expect(s.bids[0]).toMatchObject({ price: 100, size: 3, total: 3 });
    expect(s.asks[0]).toMatchObject({ price: 100.1, size: 2, total: 2 });
    expect(s.maxTotal).toBe(7);
    expect(s.spread).toBeCloseTo(0.02, 9);
    expect(groupSteps(67)[0]).toBeLessThanOrEqual(0.01);
  });
});

describe("market feed parsing", () => {
  it("parses fills and dedupes the tape", () => {
    const prints = parsePrints([
      { baseQty: "-2", price: "67.1", timestamp: "2026-12-04T05:00:01Z", transactionSignature: "a" },
      { baseQty: "1.5", price: "67.2", timestamp: "2026-12-04T05:00:02Z", transactionSignature: "b" },
      { baseQty: "0", price: "67.2", timestamp: "2026-12-04T05:00:02Z" },
    ]);
    expect(prints.map((p) => [p.side, p.size])).toEqual([
      ["buy", 1.5],
      ["sell", 2],
    ]);
    const tape = mergeTape([], prints);
    expect(mergeTape(tape, prints)).toBe(tape);
    expect(mergeTape(tape, parsePrints([{ baseQty: "3", price: "67", timestamp: "2026-12-04T05:00:03Z", transactionSignature: "c" }]))[0]!.sig).toBe("c");
  });

  it("keeps the live mark over a stale stats mark", () => {
    const prev: Tick = { symbol: "SOL", mark: 70, oracle: null, prevDay: null, change24h: null, volume24hUsd: null, openInterest: null, fundingHourly: null, at: 0 };
    const t = parseStats({ mark_price: 69, prev_day_mark_price: 50, oracle_price: 69.5, day_volume_usd: 1e6, open_interest: 10, current_funding_rate: 0.01 }, "SOL", prev);
    expect(t.mark).toBe(70);
    expect(t.change24h).toBeCloseTo(0.4, 9);
    expect(t.fundingHourly).toBeCloseTo(0.0001, 12);
    expect(t.oracle).toBe(69.5);
  });

  it("reads candle frames and REST candles", () => {
    expect(barFromFrame({ candle: { time: 60, open: 1, high: 2, low: 0.5, close: 1.5, markOpen: 1, markHigh: 2, markLow: 1, markClose: 1.4, volume: 3 } })).toMatchObject({ t: 60, c: 1.5, mc: 1.4, v: 3 });
    expect(barFromFrame({ candle: { time: 60, close: 0 } })).toBeNull();
    expect(barsFromApi([{ t: 120_000, o: 1, h: 1, l: 1, c: 1 }, { t: 60_000, o: 1, h: 1, l: 1, c: 1 }]).map((b) => b.t)).toEqual([60, 120]);
  });

  it("places times on the bar axis, extrapolating past the last bar", () => {
    const bars = [{ t: 0 }, { t: 60 }, { t: 180 }];
    expect(logicalOf(bars, 60, 60)).toBe(1);
    expect(logicalOf(bars, 120, 60)).toBeCloseTo(1.5, 9);
    expect(logicalOf(bars, 300, 60)).toBe(4);
    expect(logicalOf([], 0, 60)).toBeNull();
  });
});

describe("history", () => {
  it("parses fills, funding and collateral rows", () => {
    const f = parseFills({ data: [{ fillId: "x", marketSymbol: "ANT", baseLotsDelta: "-8.67", price: "115.31", fees: "0.31", realizedPnl: "0", timestamp: "2026-12-04T05:20:30Z", signature: "s" }] });
    expect(f[0]).toMatchObject({ symbol: "ANT", side: "sell", size: 8.67, price: 115.31, fee: 0.31 });
    const fu = parseFunding({ events: [{ timestamp: "2026-12-04T05:00:00Z", symbol: "SNDK", fundingPayment: "-0.12", fundingRatePercentage: "0.001249", positionSize: "100.4", positionSide: "Long" }] });
    expect(fu[0]).toMatchObject({ side: "long", size: 100.4, payment: -0.12 });
    const c = parseCollateral({ data: [{ category: "deposit", amount: 8_000_000_000, valueUsd: 8000, traderSubaccountIndex: 0, signature: "s", timestamp: "2026-12-03T18:44:46Z" }] });
    expect(c[0]).toMatchObject({ kind: "deposit", amount: 8000 });
  });

  it("walks past Phoenix's empty order-history pages", async () => {
    const pages = [{ data: [], nextCursor: "c1", hasMore: true }, { data: [{ side: "bid", marketSymbol: "SOL", priceUsd: "60" }], nextCursor: "c2", hasMore: true }];
    const calls: string[] = [];
    const fake = vi.fn(async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(pages[calls.length - 1]));
    }) as unknown as typeof fetch;
    const p = await fetchHistory("orders", "auth", null, 50, 4, fake);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("cursor=c1");
    expect(p.rows[0]).toMatchObject({ side: "buy", symbol: "SOL", price: 60 });
    expect(p.next).toBe("c2");
  });
});

describe("event risk", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const ev = (id: string, h: number, moves: RiskEvent["moves"], symbol?: string): RiskEvent => ({ id, kind: symbol ? "earnings" : "jobs", short: id, title: id, releaseAt: now + h * 3_600_000, moves, symbol });
  const events = [ev("old", -5, ["crypto"]), ev("jobs", 8, ["crypto", "equities"]), ev("nvda", 30, ["equities"], "NVDA"), ev("cpi", 100, ["crypto"])];

  it("keeps only releases that move the market", () => {
    expect(eventsFor("SOL", "crypto", events, now).map((e) => e.id)).toEqual(["jobs", "cpi"]);
    expect(eventsFor("NVDA", "equities", events, now).map((e) => e.id)).toEqual(["jobs", "nvda"]);
  });

  it("prices more leverage as more likely to liquidate", () => {
    const pos = (lev: number) => previewTicket({ side: "long", mode: "isolated", leverage: lev, orderType: "market", price: null, mark: 400, size: 1 }, ZEC, null, "ZEC").position!;
    const lo = oddsByEvent(pos(2), "crypto", events, now)[0]!;
    const hi = oddsByEvent(pos(10), "crypto", events, now)[0]!;
    expect(lo.event.id).toBe("jobs");
    expect(hi.withEvent).toBeGreaterThan(lo.withEvent);
    expect(bandOf(0.3)).toBe("critical");
    expect(bandOf(0.001)).toBe("calm");
  });
});

describe("formatting", () => {
  it("formats terminal numbers", () => {
    expect(tickDecimals(ZEC)).toBe(2);
    expect(tickDecimals({ tickSize: 0, baseLotsDecimals: 2 })).toBeNull();
    expect(priceDecimals(91_000)).toBe(1);
    expect(compactUsd(19_310_000)).toBe("$19.31M");
    expect(signedPct(-0.0252)).toBe("−2.52%");
    expect(fundingPct(0.000012)).toBe("+0.0012%");
    expect(toNextHour(Date.parse("2026-12-04T05:35:54Z"))).toBe("24:06");
    expect(relTime(10 * 60_000, 0)).toBe("in 10m");
    expect(relTime(-5 * 60_000, 0)).toBe("live");
  });
});

describe("rAF-batched slices", () => {
  it("notifies once per frame however many updates land", () => {
    const queue: (() => void)[] = [];
    const s = slice(0, (cb) => queue.push(cb));
    const seen: number[] = [];
    s.subscribe(() => seen.push(s.get()));
    for (let i = 1; i <= 50; i++) s.set(i);
    expect(queue).toHaveLength(1);
    queue.shift()!();
    expect(seen).toEqual([50]);
    expect(s.flushes()).toBe(1);
  });

  it("remembers the value it was created with, for hydration", () => {
    const s = slice<string | null>(null, () => undefined);
    s.set("10x long, from your ticket");
    expect(s.get()).toBe("10x long, from your ticket");
    expect(s.initial()).toBeNull();
  });
});

describe("shared websocket", () => {
  class FakeWS {
    static last: FakeWS | null = null;
    static OPEN = 1;
    readyState = 0;
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public url: string) {
      FakeWS.last = this;
    }
    send(d: string) {
      this.sent.push(d);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
  }

  it("subscribes once per channel and fans frames out to every holder", () => {
    const f = createFeed({ WebSocketImpl: FakeWS as unknown as typeof WebSocket, visibility: null, setTimer: () => 0, clearTimer: () => undefined });
    const a: unknown[] = [];
    const b: unknown[] = [];
    const offA = f.subscribe({ channel: "markPrice", symbol: "SOL" }, (m) => a.push(m));
    f.subscribe({ channel: "markPrice", symbol: "sol" }, (m) => b.push(m));
    FakeWS.last!.open();
    expect(FakeWS.last!.sent.filter((s) => s.includes('"subscribe"'))).toHaveLength(1);
    FakeWS.last!.onmessage?.({ data: JSON.stringify({ channel: "markPrice", symbol: "SOL", markPrice: 67 }) });
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    offA();
    FakeWS.last!.onmessage?.({ data: JSON.stringify({ channel: "markPrice", symbol: "SOL", markPrice: 68 }) });
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(2);
    f.close();
  });
});

describe("terminal bundle boundary", () => {
  it("client components import only types from the server data loader", () => {
    const dir = join(process.cwd(), "app/trade/_components");
    const offenders = readdirSync(dir)
      .filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"))
      .filter((f) => /^import (?!type)[^;]*from "\.\.\/_lib\/data"/m.test(readFileSync(join(dir, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
