import { describe, expect, it } from "vitest";
import type { CalendarRow } from "@/lib/calendar";
import { crowdMock, RECORDED_AT } from "@/lib/crowd/__fixtures__/mock";
import { Crowd } from "@/lib/crowd/service";
import type { CrowdBoard, CrowdMarket, CrowdOutcome } from "@/lib/crowd";
import type { RawMarket } from "@/lib/phoenix/api";
import { parseMarkets } from "@/lib/phoenix/markets";
import marketsJson from "@/lib/phoenix/__fixtures__/markets.json";
import { buildDeck } from "../trade/_lib/deck";
import type { MarketRow } from "./catalog";
import { buildPredictions, isLadder, outcomesOf, rankVenues } from "./predictions";

const H = 3600_000;
const info = parseMarkets(marketsJson as unknown as RawMarket[]);
/** Market rows as the markets view has them: only the fields the joins read are real. */
const markets = [...info.values()].map(
  (m, i) => ({ symbol: m.symbol, name: m.symbol, assetClass: m.assetClass, maxLeverage: m.tiers[0]?.maxLeverage ?? 20, mark: 100 + i, oiUsd: 1_000_000 * (i + 1) }) as unknown as MarketRow,
);

async function board(): Promise<CrowdBoard> {
  const mock = crowdMock();
  const c = new Crowd({ env: { KALSHI_PUBLIC_DISPLAY: "0" }, fetchImpl: mock.fetch, now: () => RECORDED_AT, sleep: async () => {}, resolveEvent: () => null });
  return c.board();
}
const find = (b: CrowdBoard, key: string) => b.sections.flatMap((s) => s.markets).filter((m) => m.key === key);

function row(over: Partial<CalendarRow> & Pick<CalendarRow, "id" | "kind" | "at">): CalendarRow {
  return {
    category: "rates",
    title: over.id,
    short: over.id,
    timeKnown: true,
    impact: "high",
    moves: { classes: ["crypto", "equities", "fx"], symbols: [] },
    source: { name: "Test", url: "https://example.com" },
    verified: "official",
    ...over,
  };
}

const m = (o: Partial<CrowdMarket>): CrowdMarket =>
  ({ key: "k", source: "polymarket", topic: "fed", title: "Q", shape: "categorical", headline: "h", url: "https://x", volumeUsd: null, closesAt: null, asOf: 0, outcomes: [], ...o }) as CrowdMarket;
const o = (label: string, prob: number, extra: Partial<CrowdOutcome> = {}): CrowdOutcome => ({ ref: label, label, prob, bid: null, ask: null, ...extra });

describe("outcomesOf / rankVenues", () => {
  it("a strike ladder keeps the strikes near even odds, not the 0% and 100% tails", () => {
    const ladder = m({ shape: "binary", outcomes: [o("Above 0", 1), o("Above 25k", 0.98), o("Above 50k", 0.8), o("Above 75k", 0.55), o("Above 100k", 0.35), o("Above 125k", 0.1), o("Above 150k", 0.02), o("Above 200k", 0)] });
    expect(isLadder(ladder)).toBe(true);
    const shown = outcomesOf(ladder).map((x) => x.label);
    expect(shown).toHaveLength(6);
    expect(shown).not.toContain("Above 0");
    expect(shown).not.toContain("Above 200k");
    // Venue order is kept so the ladder still reads low to high.
    expect(shown).toEqual(["Above 25k", "Above 50k", "Above 75k", "Above 100k", "Above 125k", "Above 150k"]);
  });

  it("touch ladders show the strikes nearest the mark, highest first; settled ones are dropped", () => {
    const t = m({
      shape: "touch",
      outcomes: [
        o("↑ 100", 0.01, { strike: 100, direction: "up" }),
        o("↑ 80", 0.1, { strike: 80, direction: "up" }),
        o("↑ 70", 0.4, { strike: 70, direction: "up", settled: true }),
        o("↓ 60", 0.2, { strike: 60, direction: "down" }),
        o("↓ 20", 0.001, { strike: 20, direction: "down" }),
      ],
    });
    expect(outcomesOf(t, 66).map((x) => x.label)).toEqual(["↑ 100", "↑ 80", "↓ 60"]);
  });

  it("buckets keep the venue's order; exclusive outcomes sort most likely first", () => {
    const b = m({ shape: "buckets", outcomes: [o("<1", 0.1), o("1-2", 0.6), o("2-3", 0.3)] });
    expect(outcomesOf(b).map((x) => x.label)).toEqual(["<1", "1-2", "2-3"]);
    const c = m({ outcomes: [o("Hold", 0.2), o("Cut", 0.8)] });
    expect(outcomesOf(c).map((x) => x.label)).toEqual(["Cut", "Hold"]);
  });

  it("a readable shape beats a strike ladder; then the deeper book; no volume sorts last", () => {
    const kalshi = m({ source: "kalshi", shape: "binary", volumeUsd: 9e6, outcomes: [o("a", 1), o("b", 0.9), o("c", 0.5), o("d", 0.1)] });
    const pm = m({ source: "polymarket", volumeUsd: 4e4 });
    const hl = m({ source: "hyperliquid", volumeUsd: null });
    expect(rankVenues([kalshi, hl, pm]).map((x) => x.source)).toEqual(["polymarket", "hyperliquid", "kalshi"]);
  });
});

describe("buildPredictions (recorded crowd board)", () => {
  it("one card per question, venues merged, joined to the calendar row it resolves on", async () => {
    const b = await board();
    const fed = find(b, "fed");
    expect(fed.map((x) => x.source).sort()).toEqual(["hyperliquid", "polymarket"]);
    const fedClose = fed[0]!.closesAt ?? RECORDED_AT + 5 * 24 * H;
    const payClose = find(b, "payrolls")[0]?.closesAt ?? RECORDED_AT + H;
    const rows = [
      row({ id: "fomc", kind: "fomc", at: fedClose - H, crowdKey: "fed" }),
      row({ id: "jobs", kind: "jobs", category: "jobs-growth", at: payClose - H, crowdKey: "payrolls" }),
    ];
    const view = buildPredictions({ board: b, rows, markets, info, now: RECORDED_AT });

    const cards = view.sections.flatMap((s) => s.cards);
    const fedCard = cards.find((c) => c.key === "fed")!;
    expect(cards.filter((c) => c.key === "fed")).toHaveLength(1);
    expect([fedCard.lead.source, ...fedCard.others.map((v) => v.source)].sort()).toEqual(["hyperliquid", "polymarket"]);
    expect(fedCard.event?.title).toBe("fomc");
    expect(fedCard.event?.href).toContain("fomc");
    // Three biggest shakes shown, every market in a moved class counted.
    expect(fedCard.markets.length).toBeGreaterThan(0);
    expect(fedCard.markets.length).toBeLessThanOrEqual(3);
    expect(fedCard.marketsMoved).toBe(markets.filter((x) => ["crypto", "equities", "fx"].includes(x.assetClass)).length);
    for (const x of fedCard.markets) {
      expect(x.move).toBeGreaterThan(0);
      expect(x.odds20).toBeGreaterThanOrEqual(0);
      expect(x.odds20).toBeLessThanOrEqual(1);
    }
    // Bars are a subset of the lead venue's live outcomes, at most six.
    expect(fedCard.outcomes.length).toBeGreaterThan(0);
    expect(fedCard.outcomes.length).toBeLessThanOrEqual(6);

    // Questions with no calendar row stay, with no event and no markets.
    const shutdown = cards.find((c) => c.key === "shutdown");
    if (shutdown) expect(shutdown.event).toBeNull();

    // The lead card resolves on the soonest high-impact event.
    expect(view.next?.event?.at).toBe(Math.min(...rows.map((r) => r.at)));
    expect(view.totals.questions).toBe(cards.length);
    expect(view.totals.venues).toBe(2);
    expect(view.totals.volumeUsd).toBeGreaterThan(0);
  });

  it("joins by calendar kind when the row carries no crowd key, but never across releases", async () => {
    const b = await board();
    const cpi = find(b, "cpi")[0]!;
    expect(cpi.calendarKind).toBe("cpi");
    const close = cpi.closesAt ?? RECORDED_AT + 7 * 24 * H;
    const near = buildPredictions({ board: b, rows: [row({ id: "cpi-print", kind: "cpi", category: "inflation", at: close - 2 * H })], markets, info, now: RECORDED_AT });
    expect(near.sections.flatMap((s) => s.cards).find((c) => c.key === "cpi")!.event?.title).toBe("cpi-print");
    // The same kind a month out is a different release: no join.
    const far = buildPredictions({ board: b, rows: [row({ id: "cpi-next", kind: "cpi", category: "inflation", at: close + 30 * 24 * H })], markets, info, now: RECORDED_AT });
    expect(far.sections.flatMap((s) => s.cards).find((c) => c.key === "cpi")!.event).toBeNull();
  });

  it("drops questions that closed over an hour ago", async () => {
    const b = await board();
    const late = Math.max(...b.sections.flatMap((s) => s.markets).map((x) => x.closesAt ?? 0)) + 2 * H;
    const view = buildPredictions({ board: b, rows: [], markets, info, now: late });
    expect(view.sections.flatMap((s) => s.cards).every((c) => c.closesAt === null)).toBe(true);
    expect(view.next).toBeNull();
  });
});

describe("buildDeck (terminal event deck)", () => {
  it("lists the events that move the market in the next two weeks, priced with the engine", async () => {
    const b = await board();
    const sol = info.get("SOL")!;
    const fed = find(b, "fed")[0]!;
    const rows = [
      row({ id: "past", kind: "cpi", at: RECORDED_AT - 3 * H }),
      row({ id: "fomc", kind: "fomc", at: (fed.closesAt ?? RECORDED_AT + 5 * 24 * H) - H, crowdKey: "fed" }),
      row({ id: "low", kind: "claims", at: RECORDED_AT + 24 * H, impact: "low" }),
      row({ id: "fx-only", kind: "boe", at: RECORDED_AT + 24 * H, moves: { classes: ["fx"], symbols: ["GBPUSD"] } }),
      row({ id: "far", kind: "cpi", at: RECORDED_AT + 20 * 24 * H }),
    ];
    const deck = buildDeck({ symbol: "SOL", info: sol, rows, board: b, mark: 66, now: RECORDED_AT });
    expect(deck.events.map((e) => e.id)).toEqual(["fomc"]);
    const e = deck.events[0]!;
    expect(e.jumpSd).toBeGreaterThan(0);
    expect(e.safe.long).toBeGreaterThanOrEqual(1);
    expect(e.safe.short).toBeGreaterThanOrEqual(1);
    expect(e.def.releaseAt).toBe(e.at);
    expect(e.crowd?.headline).toBeTruthy();
    expect(e.crowd!.outcomes.length).toBeLessThanOrEqual(4);
    expect(e.crowd!.others.length).toBeLessThanOrEqual(2);
  });

  it("carries the crowd's price-target ladder for the underlying, nearest strikes, highest first", async () => {
    const b = await board();
    const deck = buildDeck({ symbol: "SOL", info: info.get("SOL")!, rows: [], board: b, mark: 66, now: RECORDED_AT });
    expect(deck.events).toEqual([]);
    if (deck.touch) {
      const strikes = deck.touch.levels.map((l) => l.strike);
      expect(strikes).toEqual([...strikes].sort((a, c) => c - a));
      expect(strikes.length).toBeLessThanOrEqual(6);
      for (const l of deck.touch.levels) {
        expect(l.prob).toBeGreaterThanOrEqual(0.01);
        expect(l.prob).toBeLessThanOrEqual(0.99);
      }
    }
    // No board: the deck still answers, with no crowd anywhere.
    const bare = buildDeck({ symbol: "SOL", info: info.get("SOL")!, rows: [row({ id: "fomc", kind: "fomc", at: RECORDED_AT + H, crowdKey: "fed" })], board: null, mark: null, now: RECORDED_AT });
    expect(bare.events[0]!.crowd).toBeNull();
    expect(bare.touch).toBeNull();
    expect(bare.crowdAt).toBeNull();
  });
});
