import { describe, expect, it } from "vitest";
import type { CalendarRow } from "@/lib/calendar";
import { crowdMock, RECORDED_AT } from "@/lib/crowd/__fixtures__/mock";
import { Crowd } from "@/lib/crowd/service";
import type { CrowdBoard, CrowdMarket, CrowdOutcome } from "@/lib/crowd";
import type { RawMarket } from "@/lib/phoenix/api";
import { parseMarkets } from "@/lib/phoenix/markets";
import marketsJson from "@/lib/phoenix/__fixtures__/markets.json";
import { buildDeck, deckHistoryRefs } from "../trade/_lib/deck";
import type { MarketRow } from "./catalog";
import { buildPredictions, closeGap, isLadder, outcomesOf, rankVenues, resolveGroups, type PredCard } from "./predictions";
import { trendOf } from "./predtrends";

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

    // The page's extras: the favourite and its history token, the event id for Ask Brace,
    // and the lead event's perps with their whole liq-odds ladder.
    expect(fedCard.favorite?.prob).toBe(Math.max(...fedCard.outcomes.map((o) => o.prob)));
    expect(fedCard.lead.source === "polymarket" ? fedCard.historyRef : null).toBeTruthy();
    expect(fedCard.outcomes.some((o) => o.ref)).toBe(fedCard.lead.source === "polymarket");
    expect(fedCard.event?.id).toBe("fomc");
    expect(view.nextPerps?.lines.length).toBeGreaterThan(0);
    expect(view.nextPerps?.lines.length).toBeLessThanOrEqual(6);
    for (const l of view.nextPerps!.lines) expect(l.ladder.length).toBeGreaterThan(0);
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

  it("joins a question to the release nearest its close, multi-day rows by their window", () => {
    const D = 24 * H;
    const t0 = RECORDED_AT;
    expect(closeGap({ at: t0 }, null)).toBe(0);
    expect(closeGap({ at: t0, endAt: t0 + 4 * D }, t0 + 2 * D)).toBe(0);
    expect(closeGap({ at: t0, endAt: t0 + 4 * D }, t0 + 5 * D)).toBe(D);
    expect(closeGap({ at: t0 }, t0 - H)).toBe(H);
    // NFL weeks run Thursday to Monday. Monday night's game (3 days before next Thursday) is this week's;
    // this week's row started yesterday, and still counts until its window ends.
    const wk13 = row({ id: "nfl-13", kind: "sports", category: "sports", impact: "low", at: t0 - D, endAt: t0 + 3 * D, crowdKey: "nfl" });
    const wk14 = row({ id: "nfl-14", kind: "sports", category: "sports", impact: "low", at: t0 + 6 * D, endAt: t0 + 10 * D, crowdKey: "nfl" });
    const game = (title: string, closesAt: number) => m({ key: "nfl", topic: "sports", shape: "matchup", title, closesAt, volumeUsd: 1000, outcomes: [o("A", 0.6), o("B", 0.4)] });
    const b: CrowdBoard = {
      asOf: t0,
      sources: [],
      sections: [{ topic: "sports", label: "Sports", markets: [game("Bears vs. Packers", t0 + 3 * D), game("Jets at Bills!", t0 + 7 * D)] }],
    } as unknown as CrowdBoard;
    const cards = buildPredictions({ board: b, rows: [wk13, wk14], markets, info, now: t0 }).sections[0]!.cards;
    expect(cards.map((c) => c.event?.title)).toEqual(["nfl-13", "nfl-14"]);
    // Nearest, not first: a close nine-tenths of a day after one window and a tenth before the next.
    const tight = [row({ ...wk13, endAt: t0 + 3 * D }), row({ ...wk14, at: t0 + 4 * D })];
    const between = { ...b, sections: [{ ...b.sections[0]!, markets: [game("Late game", t0 + 3.9 * D)] }] } as CrowdBoard;
    expect(buildPredictions({ board: between, rows: tight, markets, info, now: t0 }).sections[0]!.cards[0]!.event?.title).toBe("nfl-14");
    // Ids are element ids: no spaces or pipes from the matchup title.
    for (const c of cards) expect(c.id).toMatch(/^[a-z0-9-]+$/);
    expect(new Set(cards.map((c) => c.id)).size).toBe(2);
  });

  it("an undated question joins only a release still to come", () => {
    const t0 = RECORDED_AT;
    const held = row({ id: "fomc-held", kind: "fomc", at: t0 - H, crowdKey: "fed" });
    const next = row({ id: "fomc-next", kind: "fomc", at: t0 + 30 * 24 * H, crowdKey: "fed" });
    const q = m({ key: "fed", closesAt: null, outcomes: [o("Hold", 0.9), o("Cut", 0.1)] });
    const b = { asOf: t0, sources: [], sections: [{ topic: "fed", label: "Fed", markets: [q] }] } as unknown as CrowdBoard;
    expect(buildPredictions({ board: b, rows: [held], markets, info, now: t0 }).sections[0]!.cards[0]!.event).toBeNull();
    expect(buildPredictions({ board: b, rows: [held, next], markets, info, now: t0 }).sections[0]!.cards[0]!.event?.title).toBe("fomc-next");
  });

  it("totals count only the questions shown (sports trimmed to a dozen)", () => {
    const t0 = RECORDED_AT;
    const games = Array.from({ length: 15 }, (_, i) => m({ key: "nba", topic: "sports", shape: "matchup", title: `Team ${i} vs Team ${i + 20}`, closesAt: t0 + (i + 1) * H, volumeUsd: 100, outcomes: [o("A", 0.5), o("B", 0.5)] }));
    const b = { asOf: t0, sources: [], sections: [{ topic: "sports", label: "Sports", markets: games }] } as unknown as CrowdBoard;
    const view = buildPredictions({ board: b, rows: [], markets, info, now: t0 });
    expect(view.totals.questions).toBe(12);
    expect(view.totals.volumeUsd).toBe(1200);
    expect(view.totals.venues).toBe(1);
  });

  it("drops questions that closed over an hour ago", async () => {
    const b = await board();
    const late = Math.max(...b.sections.flatMap((s) => s.markets).map((x) => x.closesAt ?? 0)) + 2 * H;
    const view = buildPredictions({ board: b, rows: [], markets, info, now: late });
    expect(view.sections.flatMap((s) => s.cards).every((c) => c.closesAt === null)).toBe(true);
    expect(view.next).toBeNull();
  });
});

describe("resolveGroups (Resolving next)", () => {
  const card = (id: string, closesAt: number | null, vol = 0): PredCard =>
    ({ id, closesAt, lead: { volumeUsd: vol }, others: [] }) as unknown as PredCard;
  // Sat Dec 5 2026, 12:00 ET.
  const now = Date.parse("2026-12-05T17:00:00Z");

  it("groups questions that resolve in the same minute under one time, soonest first", () => {
    const sun1pm = Date.parse("2026-12-06T18:00:00Z");
    const g = resolveGroups([card("a", sun1pm + 20_000), card("b", sun1pm, 5), card("c", now + 3600_000), card("d", sun1pm + 3 * 3600_000)], now);
    expect(g.map((x) => x.cards.map((c) => c.id))).toEqual([["c"], ["b", "a"], ["d"]]);
    expect(g.map((x) => x.day)).toEqual(["Today", "Tomorrow", "Tomorrow"]);
  });

  it("skips the lead, past and undated questions, and caps the count", () => {
    const list = Array.from({ length: 12 }, (_, i) => card(`q${i}`, now + (i + 1) * 3600_000));
    const g = resolveGroups([...list, card("lead", now + 60_000), card("past", now - 1), card("open", null)], now, { skip: "lead", limit: 8 });
    const ids = g.flatMap((x) => x.cards.map((c) => c.id));
    expect(ids).toHaveLength(8);
    expect(ids).not.toContain("lead");
    expect(ids).not.toContain("past");
    expect(ids).not.toContain("open");
  });

  it("lists at most a few per time, the most traded, and counts the rest so later times still show", () => {
    const sun1pm = Date.parse("2026-12-06T18:00:00Z");
    const games = Array.from({ length: 10 }, (_, i) => card(`g${i}`, sun1pm, i));
    const g = resolveGroups([...games, card("fed", sun1pm + 3 * 24 * 3600_000, 100)], now, { perGroup: 3, limit: 8 });
    expect(g[0]!.cards.map((c) => c.id)).toEqual(["g9", "g8", "g7"]);
    expect(g[0]!.more).toBe(7);
    expect(g[1]!.cards.map((c) => c.id)).toEqual(["fed"]);
  });
});

describe("trendOf", () => {
  it("a day's change and a thinned week line from the history; nothing from a single point", () => {
    const t0 = Date.parse("2026-12-01T00:00:00Z");
    const pts = Array.from({ length: 85 }, (_, i) => ({ t: t0 + i * 2 * H, p: 0.5 + i * 0.002 }));
    const t = trendOf(pts)!;
    expect(t.change24h).toBeCloseTo(0.024, 3);
    expect(t.spark.length).toBeLessThanOrEqual(29);
    expect(t.spark.at(-1)).toBeCloseTo(pts.at(-1)!.p, 3);
    expect(trendOf(pts.slice(0, 1))).toBeNull();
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

  it("shows only the crowd question that resolves on the event's own release", async () => {
    const b = await board();
    const fed = find(b, "fed")[0]!;
    const close = fed.closesAt ?? RECORDED_AT + 5 * 24 * H;
    const sol = info.get("SOL")!;
    // A meeting a month before the venue's current "fed" question (its series rolled to the next one):
    // just held, still on the deck for an hour, and no crowd shown for it.
    const held = row({ id: "fomc-held", kind: "fomc", at: RECORDED_AT - 10 * 60_000, crowdKey: "fed" });
    const now = RECORDED_AT;
    const rolled = { ...b, sections: b.sections.map((x) => ({ ...x, markets: x.markets.map((y) => (y.key === "fed" ? { ...y, closesAt: now + 30 * 24 * H } : y)) })) };
    expect(buildDeck({ symbol: "SOL", info: sol, rows: [held], board: rolled, mark: 66, now }).events[0]!.crowd).toBeNull();
    // A question with no close date can't be placed: it pairs only with a release still to come.
    const undated = { ...b, sections: b.sections.map((x) => ({ ...x, markets: x.markets.map((y) => (y.key === "fed" ? { ...y, closesAt: null } : y)) })) };
    expect(buildDeck({ symbol: "SOL", info: sol, rows: [held], board: undated, mark: 66, now }).events[0]!.crowd).toBeNull();
    const ahead = row({ id: "fomc-ahead", kind: "fomc", at: now + 2 * H, crowdKey: "fed" });
    expect(buildDeck({ symbol: "SOL", info: sol, rows: [ahead], board: undated, mark: 66, now }).events[0]!.crowd).not.toBeNull();
    // The release it does resolve on still gets it.
    const own = row({ id: "fomc", kind: "fomc", at: close - H, crowdKey: "fed" });
    expect(buildDeck({ symbol: "SOL", info: sol, rows: [own], board: b, mark: 66, now }).events[0]!.crowd).not.toBeNull();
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
    // A board that kept its timestamp but has no market (every venue failed) reads as "did not answer".
    const empty = { ...b, sections: b.sections.map((x) => ({ ...x, markets: [] })) };
    expect(buildDeck({ symbol: "SOL", info: info.get("SOL")!, rows: [], board: empty, mark: 66, now: RECORDED_AT }).crowdAt).toBeNull();
    expect(deck.crowdAt).toBe(b.asOf);
    // No board: the deck still answers, with no crowd anywhere.
    const bare = buildDeck({ symbol: "SOL", info: info.get("SOL")!, rows: [row({ id: "fomc", kind: "fomc", at: RECORDED_AT + H, crowdKey: "fed" })], board: null, mark: null, now: RECORDED_AT });
    expect(bare.events[0]!.crowd).toBeNull();
    expect(bare.touch).toBeNull();
    expect(bare.crowdAt).toBeNull();
  });
  it("follows the crowd lead's last day and week from its history, and only with history", async () => {
    const b = await board();
    const fed = find(b, "fed")[0]!;
    const sol = info.get("SOL")!;
    const rows = [row({ id: "fomc", kind: "fomc", at: (fed.closesAt ?? RECORDED_AT + 5 * 24 * H) - H, crowdKey: "fed" })];
    const refs = deckHistoryRefs({ symbol: "SOL", rows, board: b, now: RECORDED_AT });
    const plain = buildDeck({ symbol: "SOL", info: sol, rows, board: b, mark: 66, now: RECORDED_AT }).events[0]!.crowd!;
    expect(plain.change24h).toBeNull();
    expect(plain.spark).toBeNull();
    expect(plain.lead).toBeTruthy();
    if (plain.source !== "polymarket") {
      // Only Polymarket keeps history: nothing to fetch.
      expect(refs).toEqual([]);
      return;
    }
    expect(refs).toHaveLength(1);
    // Hourly for a week, rising 0.1 pt an hour: +2.4 pts over the last day.
    const t0 = RECORDED_AT - 7 * 24 * H;
    const pts = Array.from({ length: 7 * 24 + 1 }, (_, i) => ({ t: t0 + i * H, p: 0.5 + i * 0.001 }));
    const c = buildDeck({ symbol: "SOL", info: sol, rows, board: b, mark: 66, now: RECORDED_AT, histories: new Map([[refs[0]!, pts]]) }).events[0]!.crowd!;
    expect(c.change24h).toBeCloseTo(0.024, 4);
    expect(c.spark!.length).toBeLessThanOrEqual(31);
    expect(c.spark!.at(-1)).toBeCloseTo(pts.at(-1)!.p, 3);
  });

  it("carries this market's open interest at risk from the venue scan, for the scanned event only", async () => {
    const sol = info.get("SOL")!;
    const fomc = row({ id: "fomc", kind: "fomc", at: RECORDED_AT + 5 * H, eventId: "fed-x" });
    const cpi = row({ id: "cpi", kind: "cpi", at: RECORDED_AT + 30 * H });
    const sym = (symbol: string, oiUsd: number, atRiskUsd: number, positions = 4) => ({ symbol, positions, oiUsd, longUsd: oiUsd / 2, shortUsd: oiUsd / 2, atRiskUsd, expectedLiqUsd: atRiskUsd / 3, expectedLiqUsdQuiet: 1 });
    const venue = {
      v: 1 as const,
      scannedAt: RECORDED_AT - 10 * 60_000,
      coverage: { authorities: 1, fetched: 1, failed: 0, withPositions: 1, positions: 6, oiUsd: 3e6, slot: null },
      events: [
        {
          event: { id: "fed-x", kind: "fomc" as const, title: "Fed", releaseAt: fomc.at },
          board: { traders: 3, positions: 6, oiUsd: 3e6, atRiskUsd: 4e5, atRiskPositions: 2, atRiskTraders: 1, threshold: 0.25, expectedLiqUsd: 1e5, expectedLiqUsdQuiet: 1e3, expectedLiquidations: 1, expectedLiquidationsQuiet: 0, bands: [], bySymbol: [sym("BTC", 2e6, 1e5), sym("SOL", 1.2e6, 3e5)], top: [] },
        },
      ],
      perf: { ms: 1, calls: 1, retries: 0 },
      errors: [],
    };
    const deck = buildDeck({ symbol: "SOL", info: sol, rows: [fomc, cpi], board: null, mark: 66, now: RECORDED_AT, venue });
    expect(deck.events[0]!.venue).toEqual({ oiUsd: 1.2e6, positions: 4, atRiskUsd: 3e5, threshold: 0.25, expectedLiqUsd: 1e5, expectedLiqUsdQuiet: 1 });
    expect(deck.events[1]!.venue).toBeNull();
    expect(deck.venueAt).toBe(venue.scannedAt);
    // A market the scan holds no position in reads as no scan, not as zero.
    const eth = buildDeck({ symbol: "ETH", info: info.get("ETH")!, rows: [fomc], board: null, mark: 3000, now: RECORDED_AT, venue });
    expect(eth.events[0]?.venue ?? null).toBeNull();
    expect(eth.venueAt).toBeNull();
  });
});
