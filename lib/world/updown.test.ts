import { describe, expect, it } from "vitest";
import type { Who } from "@/lib/markets/service";
import { worldMock } from "./__fixtures__/world";
import { worldConfig } from "./config";
import { WorldClient } from "./client";
import { parseRoundTicker, worldCover } from "./cover";
import { chainlinkUsd as chainlinkUsdForTest, parseEvents, parseMarket } from "./parse";
import { PriceHub, type SocketLike } from "./stream";
import type { WorldCoverQuote, WorldCoverRefusal } from "./types";
import { applyTick, boardFrom, currentRound, parseTick, priceFromSubtitle, roundAsset, roundSeries } from "./updown";

const KEY = { WORLD_API_KEY: "test-key" };
const IN_OK: Who = { ipCountry: "IN", attestedCountry: "IN" };
const OPEN = Date.UTC(2026, 11, 7, 23, 15);
const s = (ms: number) => Math.floor(ms / 1000);

/** A round as World's /events?seriesTicker=WXSOL15M&withNestedMarkets=true answers it (recorded 2026-12-07, rules trimmed). */
const round = (windowMin: number, openAt: number, over: Record<string, unknown> = {}) => {
  const stamp = "26DEC072315";
  const event = `WXSOL${windowMin}M-${stamp}`;
  return {
    ticker: event,
    seriesTicker: `WXSOL${windowMin}M`,
    strikeDate: s(openAt + windowMin * 60_000),
    title: `SOL Up or Down - ${windowMin} Minutes`,
    subtitle: "On Dec 7, 2026 at 11:15PM UTC",
    settlementSources: [{ name: "Chainlink", url: "https://data.chain.link/streams/sol-usd-twap-60s-streams" }],
    volume: 4997779,
    volumeFp: "4997779",
    openInterest: 22538972,
    openInterestFp: "22538972",
    metadata: { _v: 1, feed_id_hex: "00028f80", strike_period: `${windowMin} minutes` },
    mutuallyExclusive: false,
    markets: [
      {
        ticker: `${event}-${windowMin}`,
        eventTicker: event,
        marketType: "binary",
        title: `SOL price up in next ${windowMin} mins?`,
        yesSubTitle: "Price to beat: $59.39",
        noSubTitle: "Price to beat: $59.39",
        metadata: { _v: 1, open_price: 5938832556507, close_price: null },
        openTime: s(openAt),
        closeTime: s(openAt + windowMin * 60_000),
        status: "active",
        volume: 4997779,
        volumeFp: "4997779",
        openInterest: 22538972,
        openInterestFp: "22538972",
        result: "",
        yesBid: "0.61041476",
        yesAsk: "0.86300807",
        noBid: "0.13699198",
        noAsk: "0.38963579",
        accounts: {
          CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH: {
            yesMint: "9mQnmv5HkKB28LBGrNAEG6bYWDKiEYV4M8MGXAYrpTtD",
            noMint: "HFTdEP9hMREpU8e2185Bfcb6SiYxxxGUVNETLaS84gS3",
            isInitialized: true,
          },
        },
        ...over,
      },
    ],
  };
};

describe("world up/down rounds", () => {
  it("reads the Chainlink open, the price to beat and base-unit amounts", () => {
    const [ev] = parseEvents({ events: [round(15, OPEN)] });
    const m = ev.markets[0];
    expect(m.openPrice).toBeCloseTo(59.38832556507, 8);
    expect(m.closePrice).toBeNull();
    expect(m.volumeUsd).toBeCloseTo(4.997779, 6);
    expect(m.openInterestUsd).toBeCloseTo(22.538972, 6);
    expect(ev.settlementSources?.[0].name).toBe("Chainlink");
    expect(ev.strikePeriod).toBe("15 minutes");
    expect(chainlinkUsdForTest(6_762_362_460_458_000)).toBeCloseTo(67623.6246, 3);
  });

  it("picks the round open now, and none once it has closed", () => {
    const [ev] = parseEvents({ events: [round(15, OPEN)] });
    expect(currentRound(ev.markets, OPEN + 60_000)?.ticker).toBe("WXSOL15M-26DEC072315-15");
    expect(currentRound(ev.markets, OPEN + 15 * 60_000)).toBeNull();
    expect(currentRound(ev.markets, OPEN - 1)).toBeNull();
  });

  it("builds a board shortest window first and skips windows with no open round", () => {
    const now = OPEN + 60_000;
    const board = boardFrom(
      "SOL",
      [
        { windowMin: 60, events: parseEvents({ events: [round(60, OPEN)] }) },
        { windowMin: 5, events: parseEvents({ events: [round(5, OPEN - 10 * 60_000)] }) },
        { windowMin: 15, events: parseEvents({ events: [round(15, OPEN)] }) },
      ],
      now,
    );
    expect(board.rounds.map((r) => r.windowMin)).toEqual([15, 60]);
    const r = board.rounds[0];
    expect(r.priceToBeat).toBeCloseTo(59.388, 3);
    expect(r.up).toBeCloseTo((0.61041476 + 0.86300807) / 2, 6);
    expect(r.settlement?.url).toMatch(/sol-usd-twap-60s/);
  });

  it("falls back to the subtitle when the open price is not in metadata yet", () => {
    expect(priceFromSubtitle("Price to beat: $67,623.62")).toBeCloseTo(67623.62);
    expect(priceFromSubtitle("No price")).toBeNull();
    const m = parseMarket({ ...round(5, OPEN).markets[0], metadata: { open_price: null } });
    expect(m.openPrice).toBeNull();
  });

  it("maps symbols and series", () => {
    expect(roundAsset("SOL-PERP")).toBe("SOL");
    expect(roundAsset("hype")).toBe("HYPE");
    expect(roundAsset("AAPL")).toBeNull();
    expect(roundSeries("sol", 60)).toBe("WXSOL60M");
  });

  it("parses World's websocket ticks and applies them", () => {
    const t = parseTick({ channel: "world_prices", type: "ticker", market_ticker: "WXSOL15M-26DEC072315-15", yes_bid: "0.63802748", yes_ask: "0.88101306", no_bid: "0.11898699", no_ask: "0.36203446", percentage: 0.759520245, timestamp: 1796685861 });
    expect(t).not.toBeNull();
    expect(t!.at).toBe(1796685861_000);
    expect(parseTick({ channel: "live", market_ticker: "X" })).toBeNull();
    expect(parseTick("nope")).toBeNull();
    const [ev] = parseEvents({ events: [round(15, OPEN)] });
    const r = boardFrom("SOL", [{ windowMin: 15, events: [ev] }], OPEN + 1).rounds[0];
    const next = applyTick(r, t!);
    expect(next.up).toBeCloseTo(0.759520245);
    expect(next.yesAsk).toBeCloseTo(0.88101306);
    // Without World's two-book %, the mid of the YES book.
    expect(applyTick(r, { ...t!, pct: null }).up).toBeCloseTo((0.63802748 + 0.88101306) / 2);
  });

  it("recognises round tickers and nothing else", () => {
    expect(parseRoundTicker("WXSOL15M-26DEC072315-15")).toEqual({ asset: "SOL", windowMin: 15 });
    expect(parseRoundTicker("WXHYPE60M-26DEC072300-60")).toEqual({ asset: "HYPE", windowMin: 60 });
    expect(parseRoundTicker("WXSOL15M-26DEC072315-5")).toBeNull();
    expect(parseRoundTicker("WXFEDTARGET-26DEC-D25")).toBeNull();
    expect(parseRoundTicker("WXANT5M-26DEC072315-5")).toBeNull();
  });

  it("reads a board through the client: one listing per window", async () => {
    const m = worldMock([
      [/seriesTicker=WXSOL5M/, 200, { events: [] }],
      [/seriesTicker=WXSOL15M/, 200, { events: [round(15, OPEN)] }],
      [/seriesTicker=WXSOL60M/, 500, { code: "500", msg: "boom" }],
    ]);
    const c = new WorldClient({ config: worldConfig(KEY), fetchImpl: m.fetch, sleep: async () => {} });
    const board = await c.rounds("SOL", OPEN + 60_000);
    expect(board.rounds.map((r) => r.ticker)).toEqual(["WXSOL15M-26DEC072315-15"]);
  });
});

describe("world up/down buys", () => {
  const ticker = "WXSOL15M-26DEC072315-15";
  const routes = (): [RegExp, number, unknown][] => [
    [/\/api\/v1\/market\/WXSOL15M-26DEC072315-15$/, 200, round(15, OPEN).markets[0]],
    [/\/orderbook$/, 200, { status: "active", yes: { bid: 0.61, ask: 0.863, bidQty: 11.5, askQty: 500 }, no: { bid: 0.137, ask: 0.39, bidQty: 25, askQty: 500 } }],
    [/quote-api\.world\.xyz\/order\?/, 200, { inAmount: "21575000", outAmount: "25000000", minOutAmount: "24750000", priceImpactPct: "0", slippageBps: 100, transaction: null }],
  ];

  it("quotes Up on the picked round, in money, with the Chainlink settlement named", async () => {
    const m = worldMock(routes());
    const c = new WorldClient({ config: worldConfig(KEY), fetchImpl: m.fetch, sleep: async () => {} });
    const q = (await worldCover({ kind: "updown", eventId: "world-sol-15", side: "long", market: ticker, payoutUsd: 25 }, IN_OK, c, { now: OPEN + 60_000 })) as WorldCoverQuote;
    expect(q.state).toBe("ok");
    expect(q.side).toBe("yes");
    expect(q.marketTicker).toBe(ticker);
    expect(q.payUsd).toBeCloseTo(21.58, 2);
    expect(q.getUsd).toBe(25);
    expect(q.pays).toMatch(/SOL closes this 15-minute round at or above \$59\.39 \(Chainlink 60-second average\)/);
    expect(q.executable).toBe(true);
    // The order bought YES, the Up token.
    expect(m.calls.some((u) => u.url.includes("outputMint=9mQnmv5HkKB28LBGrNAEG6bYWDKiEYV4M8MGXAYrpTtD"))).toBe(true);
  });

  it("buys Down as the NO token", async () => {
    const m = worldMock(routes());
    const c = new WorldClient({ config: worldConfig(KEY), fetchImpl: m.fetch, sleep: async () => {} });
    const q = (await worldCover({ kind: "updown", eventId: "world-sol-15", side: "short", market: ticker, payoutUsd: 25 }, IN_OK, c, { now: OPEN + 60_000 })) as WorldCoverQuote;
    expect(q.side).toBe("no");
    expect(q.pays).toMatch(/below \$59\.39/);
    expect(m.calls.some((u) => u.url.includes("outputMint=HFTdEP9hMREpU8e2185Bfcb6SiYxxxGUVNETLaS84gS3"))).toBe(true);
  });

  it("refuses a round about to close, and a restricted region before any call", async () => {
    const m = worldMock(routes());
    const c = new WorldClient({ config: worldConfig(KEY), fetchImpl: m.fetch, sleep: async () => {} });
    const late = (await worldCover({ kind: "updown", eventId: "world-sol-15", side: "long", market: ticker, payoutUsd: 25 }, IN_OK, c, { now: OPEN + 15 * 60_000 - 5_000 })) as WorldCoverRefusal;
    expect(late.state).toBe("no-market");
    const before = m.calls.length;
    const us = await worldCover({ kind: "updown", eventId: "world-sol-15", side: "long", market: ticker, payoutUsd: 25 }, { ipCountry: "US", attestedCountry: null }, c, { now: OPEN + 60_000 });
    expect(us.state).toBe("restricted");
    expect(m.calls.length).toBe(before);
  });
});

/** A socket double the hub drives synchronously. */
class FakeSocket implements SocketLike {
  readyState = 0;
  sent: unknown[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(
    readonly url: string,
    readonly headers: Record<string, string>,
  ) {}
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  push(o: unknown) {
    this.onmessage?.({ data: JSON.stringify(o) });
  }
}

describe("world price relay", () => {
  const tick = (ticker: string, yes = "0.6") => ({ channel: "world_prices", type: "ticker", market_ticker: ticker, yes_bid: yes, yes_ask: "0.7", no_bid: "0.3", no_ask: "0.4" });
  const setup = () => {
    const sockets: FakeSocket[] = [];
    const timers: { fn: () => void; ms: number }[] = [];
    const hub = new PriceHub({
      config: worldConfig(KEY),
      url: "wss://api.world.xyz/api/v1/ws",
      socket: (u, h) => {
        const so = new FakeSocket(u, h);
        sockets.push(so);
        return so;
      },
      setTimer: (fn, ms) => {
        const t = { fn, ms };
        timers.push(t);
        return t;
      },
      clearTimer: (t) => {
        const i = timers.indexOf(t as (typeof timers)[number]);
        if (i >= 0) timers.splice(i, 1);
      },
      random: () => 0,
    });
    return { hub, sockets, timers };
  };

  it("shares one upstream socket, sends the key as a header, and fans ticks out", () => {
    const { hub, sockets } = setup();
    const a: string[] = [];
    const b: string[] = [];
    hub.subscribe(["T1", "T2"], (t) => a.push(t.ticker));
    hub.subscribe(["T2"], (t) => b.push(t.ticker));
    expect(sockets).toHaveLength(1);
    expect(sockets[0].headers["x-api-key"]).toBe("test-key");
    sockets[0].open();
    expect(sockets[0].sent).toEqual([{ type: "subscribe", channel: "world_prices", tickers: ["T1", "T2"] }]);
    sockets[0].push(tick("T2"));
    sockets[0].push(tick("T1"));
    sockets[0].push(tick("OTHER"));
    expect(a).toEqual(["T2", "T1"]);
    expect(b).toEqual(["T2"]);
  });

  it("forwards only changed quotes (World repeats an unchanged quote every slot)", () => {
    const { hub, sockets } = setup();
    const got: number[] = [];
    hub.subscribe(["T1"], (t) => got.push(t.yesBid ?? 0));
    sockets[0].open();
    sockets[0].push(tick("T1", "0.6"));
    sockets[0].push(tick("T1", "0.6"));
    sockets[0].push(tick("T1", "0.61"));
    expect(got).toEqual([0.6, 0.61]);
    expect(hub.dropped).toBe(1);
  });

  it("replays the last tick to a new listener and unsubscribes upstream when the last one leaves", () => {
    const { hub, sockets } = setup();
    const off1 = hub.subscribe(["T1"], () => {});
    sockets[0].open();
    sockets[0].push(tick("T1", "0.55"));
    const got: number[] = [];
    const off2 = hub.subscribe(["T1"], (t) => got.push(t.yesBid ?? 0));
    expect(got).toEqual([0.55]);
    off1();
    expect(sockets[0].sent).toHaveLength(1);
    off2();
    expect(sockets[0].sent.at(-1)).toEqual({ type: "unsubscribe", channel: "world_prices", tickers: ["T1"] });
  });

  it("reconnects with backoff and re-subscribes what is still wanted", () => {
    const { hub, sockets, timers } = setup();
    hub.subscribe(["T1"], () => {});
    sockets[0].open();
    sockets[0].readyState = 3;
    sockets[0].onclose?.({});
    expect(hub.state).toBe("retrying");
    expect(timers.at(-1)!.ms).toBe(500);
    timers.at(-1)!.fn();
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    expect(sockets[1].sent).toEqual([{ type: "subscribe", channel: "world_prices", tickers: ["T1"] }]);
    // A second drop waits longer.
    sockets[1].readyState = 3;
    sockets[1].onclose?.({});
    expect(timers.at(-1)!.ms).toBe(500);
    sockets[1].onclose = null;
  });

  it("closes the upstream socket once idle", () => {
    const { hub, sockets, timers } = setup();
    const off = hub.subscribe(["T1"], () => {});
    sockets[0].open();
    off();
    const idle = timers.at(-1)!;
    expect(idle.ms).toBe(20_000);
    idle.fn();
    expect(sockets[0].readyState).toBe(3);
    expect(hub.state).toBe("idle");
  });

  it("refuses to relay without a key", () => {
    const hub = new PriceHub({ config: worldConfig({}), socket: () => new FakeSocket("", {}) });
    expect(() => hub.subscribe(["T1"], () => {})).toThrow(/no World API key/);
  });
});
