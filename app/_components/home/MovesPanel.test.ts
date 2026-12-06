import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { calendar } from "@/lib/calendar";
import type { RawMarket } from "@/lib/phoenix/api";
import { buildMarketBoard } from "@/lib/phoenix";
import marketsJson from "@/lib/phoenix/__fixtures__/markets.json";
import statsJson from "@/lib/phoenix/__fixtures__/stats.json";
import { parseMarkets } from "@/lib/phoenix/markets";
import { parseMarketStatsList } from "@/lib/phoenix/stats";
import type { MarketRow } from "../../_lib/catalog";
import { moveLines, type MoveLine } from "../../_lib/home";
import { MovesPanel } from "./MovesPanel";

const line = (o: Partial<MoveLine> & Pick<MoveLine, "symbol" | "ladder">): MoveLine => ({
  name: o.symbol,
  assetClass: "crypto",
  move: 0.02,
  oiUsd: 1_000_000,
  maxLeverage: 20,
  safe: 10,
  mark: 100,
  ...o,
});

const LADDER = [
  { leverage: 5, long: 0.0001, short: 0.0002 },
  { leverage: 10, long: 0.012, short: 0.02 },
  { leverage: 20, long: 0.14, short: 0.3 },
];

const render = (moves: MoveLine[], o: { marketsMoved?: number; oiMoved?: number } = {}) =>
  renderToStaticMarkup(h(MovesPanel, { id: "fed-x", moves, marketsMoved: o.marketsMoved ?? 115, oiMoved: o.oiMoved ?? 45_700_000, href: "/e/fed-x" }));

/** Markup as the reader sees it: tags dropped (figures render as odometer digit spans). */
const text = (html: string) => html.replace(/<[^>]+>/g, "");

/** The odds block rendered for one leverage, as text: from its data-lev to the next block or the card's end. */
function oddsText(html: string, lev: number): string[] {
  return [...html.matchAll(new RegExp(`data-lev="${lev}"[^>]*>(.*?)(?=<span class="[^"]*" data-lev=|</a>)`, "g"))].map((m) => text(m[1]!));
}

describe("MovesPanel", () => {
  it("renders every leverage from the ladder, 20x checked by default, worst side with band and word", () => {
    const html = render([line({ symbol: "BTC", ladder: LADDER })]);
    const checked = [...html.matchAll(/<input[^>]*>/g)].filter((m) => m[0].includes('checked=""')).map((m) => m[0].match(/value="(\d+)"/)![1]);
    expect(checked).toEqual(["20"]);
    // Worst side at each rung: 0.02% calm, 2% watch, 30% critical.
    expect(html).toMatch(/data-lev="5" data-band="calm"/);
    expect(html).toMatch(/data-lev="10" data-band="watch"/);
    expect(html).toMatch(/data-lev="20" data-band="critical"/);
    expect(oddsText(html, 20)[0]).toContain("30%");
    expect(oddsText(html, 20)[0]).toContain("Severe");
    expect(oddsText(html, 10)[0]).toContain("2.0%");
    expect(oddsText(html, 10)[0]).toContain("Watch");
  });

  it("gives the meter its band, so the stylesheet lights one to four steps", () => {
    const html = render([line({ symbol: "BTC", ladder: LADDER })]);
    const meters = [...html.matchAll(/data-lev="(\d+)" data-band="(\w+)"[^]*?<i class="[^"]*" aria-hidden="true"><\/i>/g)].map((m) => [m[1], m[2]]);
    expect(meters).toEqual([
      ["5", "calm"],
      ["10", "watch"],
      ["20", "critical"],
    ]);
  });

  it("says when a market caps below the chosen leverage", () => {
    const html = render([line({ symbol: "XAU", maxLeverage: 10, ladder: LADDER.slice(0, 2) })]);
    expect(oddsText(html, 20)[0]).toContain("10x max");
    expect(oddsText(html, 10)[0]).not.toContain("max");
  });

  it("shows a dash, not 0%, when the engine has no odds for a market", () => {
    const html = render([line({ symbol: "NEW", ladder: [] })]);
    expect(oddsText(html, 20)[0]).toBe("—No odds");
  });

  it("keeps the summary apart from the markets, and never shows $0 open interest", () => {
    const ok = render([line({ symbol: "BTC", ladder: LADDER })]);
    expect(ok).toContain("<aside");
    expect(text(ok)).toContain("$45.7M");
    expect(ok).toContain("The market it moves most by open interest");
    const down = render([line({ symbol: "BTC", ladder: LADDER })], { oiMoved: 0 });
    expect(down).toContain("Open interest unavailable");
    expect(down).not.toContain("$0");
    expect(down).not.toContain("it moves most");
  });

  it("caps at four markets and says so when none is priced off the event", () => {
    const many = render(["A", "B", "C", "D", "E"].map((symbol) => line({ symbol, ladder: LADDER })));
    expect(many.match(/<li>/g)).toHaveLength(4);
    expect(render([], { marketsMoved: 0 })).toContain("No Phoenix market is priced off it.");
  });

  it("lays the grid out by count, so one, two or three markets never leave a hole", () => {
    const of = (n: number) => render(["A", "B", "C", "D"].slice(0, n).map((symbol) => line({ symbol, ladder: LADDER })));
    const wide = (html: string) => [...html.matchAll(/<li( data-wide="")?>/g)].map((m) => Boolean(m[1]));
    // Four: a 2 × 2 of tight cards. Three: two over one wide. Two: two wide. One: a single wide card.
    expect(wide(of(4))).toEqual([false, false, false, false]);
    expect(wide(of(3))).toEqual([false, false, true]);
    expect(wide(of(2))).toEqual([true, true]);
    expect(wide(of(1))).toEqual([true]);
    for (const n of [1, 2, 3, 4]) expect(of(n)).toContain(`data-n="${n}"`);
    // A wide card says what a tight one has no room for; alone, the market's max leverage too.
    expect(text(of(4))).not.toContain("Under 1% up to");
    expect(text(of(2)).match(/Under 1% up to10x/g)).toHaveLength(2);
    expect(text(of(2))).toContain("Open interest$1M");
    expect(text(of(2))).not.toContain("Max leverage");
    expect(text(of(1))).toContain("Max leverage20x");
    // The odds stay the last thing in each card, whatever its width.
    expect(oddsText(of(1), 20)[0]).toContain("30%");
  });

  it("gives each slide its own radio group, so carousel slides toggle independently", () => {
    const a = render([line({ symbol: "BTC", ladder: LADDER })]);
    expect(a).toContain('name="lev-fed-x"');
    expect(a).toContain('id="lev-fed-x-5"');
    expect(a).toContain('for="lev-fed-x-5"');
  });
});

describe("moveLines", () => {
  const NOW = Date.UTC(2026, 11, 5, 14);
  const info = parseMarkets(marketsJson as unknown as RawMarket[]);
  const board = buildMarketBoard(info.values(), parseMarketStatsList(statsJson as never), NOW);
  const markets = board.map((b) => ({
    symbol: b.symbol,
    name: b.name,
    assetClass: b.assetClass,
    maxLeverage: b.maxLeverage,
    oiUsd: b.stats ? b.stats.openInterest * b.stats.markPrice : 0,
    mark: b.stats?.markPrice ?? null,
  })) as unknown as MarketRow[];
  const marks = new Map(markets.map((m) => [m.symbol, m.mark]));
  const rows = calendar({ from: NOW, to: NOW + 60 * 86_400_000, markets: info.values() }).filter((r) => r.impact === "high");

  it("returns the top four with the full 5x/10x/20x ladder, their marks, and the count and open interest of all moved", () => {
    expect(rows.length).toBeGreaterThan(0);
    const row = rows[0]!;
    const { moves, moved, oiUsd } = moveLines(row, markets, info, marks);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.length).toBeLessThanOrEqual(4);
    expect(moved).toBeGreaterThanOrEqual(moves.length);
    expect(oiUsd).toBeGreaterThanOrEqual(moves.reduce((a, m) => a + m.oiUsd, 0) - 1e-6);
    for (const m of moves) {
      expect(m.move).toBeGreaterThan(0);
      expect(m.mark).toBe(marks.get(m.symbol) ?? null);
      const levs = m.ladder.map((o) => o.leverage);
      for (const l of [5, 10, 20].filter((x) => x <= m.maxLeverage)) expect(levs).toContain(l);
    }
    // Ranked by dollars a typical move shakes.
    const w = moves.map((m) => (m.oiUsd + 1) * m.move);
    expect([...w].sort((a, b) => b - a)).toEqual(w);
  });
});
