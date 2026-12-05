import { describe, expect, it } from "vitest";
import { MACRO_EVENTS } from "@/lib/events";
import { eventTouch, holdForDistance, modelFor, quietTouch } from "@/lib/odds";
import jupPositions from "./__fixtures__/jupiter-perps-positions.json";
import { nextEventFor, priceBook, priceVenuePosition, venueDistance, VENUE_HOLD_PATHS } from "./odds";
import { parseJupiterPerps } from "./parse";
import type { VenuePosition } from "./types";

const W = "CHq7sweZ5nvSsbAi43CaSd55zdoWwbZ77QFiHvTtSnVv";
const FED = MACRO_EVENTS.find((e) => e.id === "fed-2026-12-09")!;
const NOW = FED.releaseAt - 2 * 3600_000;
const { positions } = parseJupiterPerps(jupPositions, W);
const short = positions.find((p) => p.side === "short")!;
const long = positions.find((p) => p.side === "long")!;

describe("Jupiter Perps priced by the Brace engine", () => {
  it("measures distance to the venue's own liquidation price", () => {
    expect(venueDistance(short)).toBeCloseTo((68.73 - 67.79) / 67.79, 10);
    expect(venueDistance({ side: "long", mark: 100, liq: 80 })).toBeCloseTo(0.2, 12);
    expect(venueDistance({ side: "long", mark: 100, liq: null })).toBeNull();
    // Already through the level: zero distance, certain touch.
    expect(venueDistance({ side: "long", mark: 100, liq: 101 })).toBe(0);
  });

  it("gives a 1.4%-away short far higher odds through the Fed than a 2.3x long", () => {
    const s = priceVenuePosition(short, FED, NOW)!;
    const l = priceVenuePosition(long, FED, NOW)!;
    expect(s.moved).toBe(true);
    expect(s.withEvent).toBeGreaterThan(s.quiet);
    expect(s.withEvent).toBeGreaterThan(0.2);
    expect(l.withEvent).toBeLessThan(0.01);
    expect(s.hold).toBeGreaterThanOrEqual(s.withEvent * 0.9);
  });

  it("is the engine's own window and hold figure for that distance", () => {
    const d = venueDistance(short)!;
    const o = priceVenuePosition(short, FED, NOW)!;
    const m = modelFor({ symbol: "SOL" }, FED);
    expect(o.withEvent).toBe(eventTouch(d, "short", m.model, m.window));
    expect(o.quiet).toBe(quietTouch(d, "short", m.annualVol, m.window.minutes, m.tailDf));
    expect(o.hold).toBe(holdForDistance(d, "short", "SOL", "crypto", m.annualVol, FED, [FED], NOW, { paths: VENUE_HOLD_PATHS, tailDf: m.tailDf }).touch);
  });

  it("prices quiet-only when the release does not move the asset", () => {
    const earnings = { ...FED, id: "earnings-nvda-2026-12-09", kind: "earnings" as const, symbol: "NVDA" };
    const o = priceVenuePosition(short, earnings, NOW)!;
    expect(o.moved).toBe(false);
    expect(o.withEvent).toBe(o.quiet);
  });

  it("picks the next release that moves the position", () => {
    const p = { symbol: "SOL" } as VenuePosition;
    expect(nextEventFor(p, MACRO_EVENTS, Date.parse("2026-12-05T12:00:00Z"))!.id).toBe("fed-2026-12-09");
  });

  it("prices a book worst first, a position with no level last", () => {
    const noLiq = { ...long, id: "x", liq: null };
    const book = priceBook([long, noLiq, short], MACRO_EVENTS, NOW);
    expect(book.map((b) => b.position.id)).toEqual([short.id, long.id, "x"]);
    expect(book[0].event?.id).toBe("fed-2026-12-09");
    expect(book[2].odds).toBeNull();
  });
});
