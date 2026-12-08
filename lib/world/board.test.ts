import { describe, expect, it } from "vitest";
import raw from "./__fixtures__/ticker-events.json";
import { boardCard, boardCardFor, boardOutcomes, isStrikeLadder, worldBoard, OUTCOMES_MAX } from "./board";
import { lowerBound } from "./ticker";
import { parseEvents } from "./parse";
import type { WorldEvent } from "./types";

/** 12:21:40 UTC on Dec 8, 2026, as in ticker.test.ts. */
const NOW = 1_796_732_500_000;

const byCategory = Object.entries(raw.categories).map(([category, v]) => ({ category, events: parseEvents(v) }));
const ev = (ticker: string): WorldEvent => byCategory.flatMap((c) => c.events).find((e) => e.ticker === ticker)!;
const board = worldBoard(byCategory, NOW);
const cards = board.flatMap((s) => s.cards);

describe("World board (real listings, Dec 8 2026)", () => {
  it("sections follow World's categories in board order, economics first", () => {
    expect(board.map((s) => s.category)).toEqual(["economics", "finance", "crypto"]);
    expect(board.map((s) => s.label)).toEqual(["Economics", "Finance", "Crypto"]);
  });

  it("the Fed's next meeting leads economics and is tied to Brace's fed question", () => {
    const fed = board[0]!.cards[0]!;
    expect(fed.ticker).toBe("WXFEDTARGET-26DEC");
    expect(fed.topic).toBe("fed");
    expect(fed.headline).toBe("25 bps increase 97%");
    expect(fed.outcomes[0]!.label).toBe("25 bps increase");
    expect(fed.url).toBe("https://world.xyz/event/WXFEDTARGET-26DEC");
    expect(boardCardFor(board, "fed")).toBe(fed);
    expect(boardCardFor(board, "cpi")).toBeNull();
    // Another meeting is not the same question.
    expect(boardCardFor(board, "fed", fed.closesAt! + 2 * 86_400_000)).toBe(fed);
    expect(boardCardFor(board, "fed", fed.closesAt! + 40 * 86_400_000)).toBeNull();
  });

  it("Up/Down rounds stay on the rounds board, not here", () => {
    expect(cards.some((c) => /^WX[A-Z0-9]+\d+M$/.test(c.series))).toBe(false);
    expect(boardCard(byCategory.find((c) => c.category === "crypto")!.events.find((e) => e.seriesTicker === "WXSOL60M")!, "crypto")).toBeNull();
  });

  it("nothing quoted: not shown, never a guessed number", () => {
    expect(cards.find((c) => c.ticker === "WXLAYOFFS-26YE")).toBeUndefined();
    expect(cards.find((c) => c.ticker === "WXBTCYR-26LOW")).toBeUndefined();
  });

  it("outcomes are World's quotes, likeliest first (ladders by strike), capped, with the rest counted", () => {
    for (const c of cards) {
      expect(c.outcomes.length).toBeLessThanOrEqual(OUTCOMES_MAX);
      const ladder = isStrikeLadder(ev(c.ticker));
      for (let i = 1; i < c.outcomes.length; i++) {
        if (ladder) expect(lowerBound(c.outcomes[i - 1]!.label)!).toBeLessThan(lowerBound(c.outcomes[i]!.label)!);
        else expect(c.outcomes[i - 1]!.prob).toBeGreaterThanOrEqual(c.outcomes[i]!.prob);
      }
      for (const o of c.outcomes) {
        expect(o.prob).toBeGreaterThanOrEqual(0);
        expect(o.prob).toBeLessThanOrEqual(1);
      }
    }
    const spx = ev("WXSPX-26YE");
    const all = boardOutcomes(spx);
    const card = cards.find((c) => c.ticker === "WXSPX-26YE")!;
    expect(card.more).toBe(all.length - card.outcomes.length);
  });

  it("a threshold ladder (CPI's 2026 peak) reads low strike to high", () => {
    const cpi = cards.find((c) => c.ticker === "WXCPIMAX-26YE")!;
    expect(isStrikeLadder(ev("WXCPIMAX-26YE"))).toBe(true);
    const strikes = cpi.outcomes.map((o) => lowerBound(o.label)!);
    expect(strikes).toEqual([...strikes].sort((a, b) => a - b));
    expect(isStrikeLadder(ev("WXFEDTARGET-26DEC"))).toBe(false);
  });

  it("a one-market question reads as Yes", () => {
    const pos = cards.find((c) => c.ticker === "WXSPXPOS-26YE")!;
    expect(pos.outcomes).toHaveLength(1);
    expect(pos.outcomes[0]!.label).toBe("Yes");
  });

  it("within a category, volume orders everything after the shared question", () => {
    for (const s of board) {
      const rest = s.cards.filter((c) => !c.topic);
      for (let i = 1; i < rest.length; i++) expect(rest[i - 1]!.volumeUsd).toBeGreaterThanOrEqual(rest[i]!.volumeUsd);
      expect(s.cards.length).toBeLessThanOrEqual(6);
      expect(s.count).toBeGreaterThanOrEqual(s.cards.length);
    }
  });

  it("a closed question is left out", () => {
    const later = worldBoard(byCategory, Date.UTC(2026, 11, 10));
    expect(boardCardFor(later, "fed")).toBeNull();
  });

  it("a category World did not answer for is simply absent", () => {
    expect(worldBoard([], NOW)).toEqual([]);
    expect(worldBoard(byCategory.filter((c) => c.category !== "economics"), NOW).map((s) => s.category)).toEqual(["finance", "crypto"]);
  });
});
