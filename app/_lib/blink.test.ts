import { describe, expect, it } from "vitest";
import { MACRO_EVENTS } from "@/lib/events";
import { holdFor, oddsByEvent, type RiskEvent } from "@/lib/terminal/risk";
import type { Position } from "@/lib/types";
import { ACTION_HEADERS, ACTIONS_JSON, cutTo, defaultTarget, introAction, phoenixLine, phoenixLines, safeDecode, venueLines, walletAction, type WalletOdds } from "./blink";
import { embedHtml } from "./embed";

const BASE = "https://brace.example";
const W = "CHq7sweZ5nvSsbAi43CaSd55zdoWwbZ77QFiHvTtSnVv";
const FED = MACRO_EVENTS.find((e) => e.id === "fed-2026-12-09")!;
const NOW = FED.releaseAt - 4 * 86_400_000;
const EVENTS: RiskEvent[] = MACRO_EVENTS.map((e) => ({ id: e.id, kind: e.kind, short: e.short, title: e.title, releaseAt: e.releaseAt, moves: e.moves }));

const pos = (o: Partial<Position>): Position =>
  ({
    id: `${W}:0:0:SOL`,
    symbol: "SOL",
    side: "long",
    size: 100,
    entryPrice: 60,
    markPrice: 60,
    notional: 6_000,
    collateral: 300,
    leverage: 20,
    maintenanceRate: 0.02,
    marginMode: "cross",
    subaccountIndex: 0,
    otherMaintenanceMargin: 0,
    unrealizedPnl: 0,
    phoenixLiquidationPrice: null,
    ...o,
  }) as Position;

const sol20 = pos({});
const btc2 = pos({ id: `${W}:0:0:BTC`, symbol: "BTC", side: "short", size: 0.1, markPrice: 90_000, entryPrice: 90_000, notional: 9_000, collateral: 4_500, leverage: 2 });

describe("wallet odds lines", () => {
  it("are the position cards' numbers: hold-through first, then the window and a quiet day", () => {
    const [l] = phoenixLines({ positions: [sol20] }, EVENTS, () => "crypto", NOW);
    const o = oddsByEvent(sol20, "crypto", EVENTS, NOW, 1, {}, true)[0];
    expect(l.event?.id).toBe("fed-2026-12-09");
    expect(l.hold).toBe(o.holdThrough);
    expect(l.window).toBe(o.withEvent);
    expect(l.quiet).toBe(o.quiet);
    expect(l.hold!).toBeGreaterThan(l.window!);
  });

  it("suggest the Neutralize default cut and price it the same way", () => {
    expect([defaultTarget(20), defaultTarget(7), defaultTarget(3), defaultTarget(1.5)]).toEqual([5, 3, 1, 1]);
    const [l] = phoenixLines({ positions: [sol20] }, EVENTS, () => "crypto", NOW);
    const c = cutTo(sol20, 5)!;
    expect(c.size).toBeCloseTo(75, 9);
    expect(l.cut).toEqual({ leverage: 5, size: c.size, hold: holdFor(c.position, "crypto", EVENTS, oddsByEvent(sol20, "crypto", EVENTS, NOW, 1)[0].event, NOW).touch });
    expect(l.cut!.hold).toBeLessThan(l.hold! / 2);
    expect(cutTo(pos({ leverage: 0.8 }), 1)).toBeNull();
  });

  it("sort the worst hold first", () => {
    const lines = phoenixLines({ positions: [btc2, sol20] }, EVENTS, () => "crypto", NOW);
    expect(lines.map((l) => l.symbol)).toEqual(["SOL", "BTC"]);
  });
});

describe("Solana Action cards", () => {
  const w = (lines = phoenixLines({ positions: [sol20, btc2] }, EVENTS, () => "crypto", NOW)): WalletOdds => ({ address: W, owner: W, asOf: NOW, phoenix: "ok", lines });

  it("intro: one post button that reads the signer's book", () => {
    const a = introAction(BASE);
    expect(a.type).toBe("action");
    expect(a.icon).toBe(`${BASE}/api/actions/odds/image`);
    expect(a.links!.actions).toEqual([{ type: "post", label: "Check my liq odds", href: `${BASE}/api/actions/odds?do=check` }]);
  });

  it("a wallet: the worst position's odds as the title, a reduce-only cut for that wallet, the World hedge and the full page", () => {
    const a = walletAction(BASE, w());
    expect(a.title).toMatch(/liq odds for SOL 20x long through the Fed$/);
    expect(a.description).toContain("from now through the Fed");
    expect(a.description).toContain("Cut SOL to 5x");
    // Fetched by URL, the card may be someone else's: the cut names its wallet, and "My liq odds" prices the viewer's own.
    expect(a.links!.actions.map((x) => [x.type, x.label])).toEqual([
      ["transaction", "Cut SOL to 5x"],
      ["external-link", "Hedge the Fed on World"],
      ["external-link", "Every release"],
      ["post", "My liq odds"],
    ]);
    expect(a.links!.actions[0].href).toBe(`${BASE}/api/actions/odds?do=reduce&key=SOL-0&lev=5&w=${W}`);
    // The signer's own card (after "Check my liq odds") needs no second check button.
    expect(walletAction(BASE, w(), { owner: true }).links!.actions.map((x) => x.label)).not.toContain("My liq odds");
    expect(a.links!.actions[1].href).toBe(`${BASE}/w/${W}/n/SOL-0?e=fed-2026-12-09&play=hedge`);
    for (const x of a.links!.actions) expect(x.href.startsWith(BASE)).toBe(true);
  });

  it("an empty wallet, or Phoenix down, never offers a transaction", () => {
    const empty = walletAction(BASE, w([]));
    expect(empty.links!.actions.some((x) => x.type === "transaction")).toBe(false);
    const down = walletAction(BASE, { address: W, owner: null, asOf: NOW, phoenix: "down", lines: [] });
    expect(down.disabled).toBe(true);
    expect(down.error?.message).toBeTruthy();
    expect(down.links).toBeUndefined();
  });

  it("never offers a cut when Phoenix gave no owner, and says so when only Jupiter is shown", () => {
    const jup = venueLines([
      {
        position: { venue: "jupiter-perps", id: "j", symbol: "SOL", venueSymbol: "SOL", side: "short", sizeUsd: 1e4, size: 100, entry: 60, mark: 60, liq: 63, leverage: 15, marginMode: "isolated", collateralUsd: 700, unrealizedPnl: 0 },
        event: { id: FED.id, title: FED.title, short: FED.short, releaseAt: FED.releaseAt },
        odds: { positionId: "j", eventId: FED.id, distance: 0.05, withEvent: 0.2, quiet: 0.01, hold: 0.3, moved: true },
      },
    ]);
    const a = walletAction(BASE, { address: W, owner: null, asOf: NOW, phoenix: "down", lines: jup });
    expect(a.description.startsWith("Phoenix didn't answer just now")).toBe(true);
    expect(a.links!.actions.some((x) => x.type === "transaction")).toBe(false);
  });

  it("an empty or unpriced card still lets a viewer price their own book, and says when Phoenix is down", () => {
    const empty = walletAction(BASE, { address: W, owner: null, asOf: NOW, phoenix: "none", lines: [] });
    expect(empty.links!.actions.map((x) => [x.type, x.label])).toEqual([
      ["external-link", "Open Brace"],
      ["post", "My liq odds"],
    ]);
    expect(walletAction(BASE, { address: W, owner: null, asOf: NOW, phoenix: "none", lines: [] }, { owner: true }).links!.actions.map((x) => x.label)).toEqual(["Open Brace"]);
    const unpriced = venueLines([
      {
        position: { venue: "jupiter-perps", id: "j", symbol: "SOL", venueSymbol: "SOL", side: "long", sizeUsd: 1e4, size: 100, entry: 60, mark: 60, liq: null, leverage: 2, marginMode: "isolated", collateralUsd: 5e3, unrealizedPnl: 0 },
        event: null,
        odds: null,
      },
    ]);
    const a = walletAction(BASE, { address: W, owner: null, asOf: NOW, phoenix: "down", lines: unpriced });
    expect(a.description.startsWith("Phoenix didn't answer just now")).toBe(true);
    expect(a.links!.actions.some((x) => x.type === "transaction")).toBe(false);
  });

  it("the done card is sized from the link's own target, and bad escapes don't throw", () => {
    const l = phoenixLine(sol20, EVENTS, () => "crypto", NOW, 8);
    expect(l.cut?.leverage).toBe(8);
    expect(l.cut?.size).toBeCloseTo(60, 9);
    expect(safeDecode("%")).toBe("%");
    expect(safeDecode("a%20b")).toBe("a b");
  });

  it("headers and actions.json follow the spec", () => {
    expect(ACTION_HEADERS["access-control-allow-origin"]).toBe("*");
    expect(ACTION_HEADERS["x-blockchain-ids"]).toBe("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp");
    expect(ACTION_HEADERS["access-control-expose-headers"]).toContain("X-Action-Version");
    expect(ACTIONS_JSON.rules).toContainEqual({ pathPattern: "/w/*", apiPath: "/api/actions/odds/w/*" });
  });
});

describe("embed card", () => {
  it("is one self-contained document: no script, no external fetch, escaped", () => {
    const lines = phoenixLines({ positions: [sol20] }, EVENTS, () => "crypto", NOW);
    const html = embedHtml({ address: W, owner: W, asOf: NOW, phoenix: "ok", lines }, BASE);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).not.toMatch(/<script|<link|<img|@import|url\(/i);
    expect(html).toContain(`href="${BASE}/w/${W}"`);
    expect(html).toContain("through the Fed");
    expect(Buffer.byteLength(html)).toBeLessThan(6_000);
    const evil = embedHtml({ address: W, owner: W, asOf: NOW, phoenix: "ok", lines: [{ ...lines[0], symbol: '<img src=x onerror="x">' }] }, BASE);
    expect(evil).not.toContain("<img");
  });

  it("says so when Phoenix is down or the wallet is empty", () => {
    expect(embedHtml({ address: W, owner: null, asOf: NOW, phoenix: "down", lines: [] }, BASE)).toContain("Phoenix didn't answer");
    expect(embedHtml({ address: W, owner: null, asOf: NOW, phoenix: "none", lines: [] }, BASE, { theme: "light" })).toContain("No open Phoenix or Jupiter perps");
  });
});
