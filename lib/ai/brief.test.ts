import { describe, expect, it } from "vitest";
import { JOBS_TEST_EVENT, solLong20x } from "@/lib/odds/fixtures";
import { windowOdds, computeLiqOdds } from "@/lib/odds";
import type { WorldMarketView } from "@/lib/world/market";
import { briefPrompt, cleanSummary, eventBrief, fallbackSummary, parseSubject, worldBrief } from "./brief";

const NOW = Date.UTC(2026, 11, 8, 13, 20);

const round = (over: Partial<WorldMarketView> = {}): WorldMarketView => ({
  ticker: "WXSOL60M-26DEC081300-60",
  eventTicker: "WXSOL60M-26DEC081300",
  kind: "round",
  title: "SOL Up or Down · 1 hour",
  question: "SOL price up in next 60 mins?",
  yesLabel: "Up",
  noLabel: "Down",
  asset: "SOL",
  windowMin: 60,
  status: "active",
  result: null,
  openTime: Date.UTC(2026, 11, 8, 13),
  closeTime: Date.UTC(2026, 11, 8, 14),
  priceToBeat: 99.5,
  closePrice: null,
  yesBid: 0.6,
  yesAsk: 0.62,
  noBid: 0.38,
  noAsk: 0.4,
  prob: 0.61,
  volumeUsd: 5.2,
  openInterestUsd: 3.3,
  rules: [],
  settlement: { name: "Chainlink", url: "https://data.chain.link/streams/sol-usd-twap-60s-streams" },
  url: "https://world.xyz/market/WXSOL60M-26DEC081300-60",
  eventUrl: "https://world.xyz/event/WXSOL60M-26DEC081300",
  braceEventId: null,
  book: { yes: { bid: 0.6, ask: 0.62, bidQty: 16, askQty: 16, at: NOW }, no: null },
  history: [
    { t: Date.UTC(2026, 11, 8, 13), p: 0.5 },
    { t: NOW, p: 0.61 },
  ],
  spot: [],
  trades: [],
  past: [],
  siblings: [],
  missing: [],
  asOf: NOW,
  ...over,
});

describe("brief subjects", () => {
  it("takes a World market or a release id, nothing else", () => {
    expect(parseSubject("world:WXSOL60M-26DEC081300-60")).toEqual({ kind: "world", ticker: "WXSOL60M-26DEC081300-60" });
    expect(parseSubject("world:WXFEDTARGET-26DEC-I25")).toEqual({ kind: "world", ticker: "WXFEDTARGET-26DEC-I25" });
    expect(parseSubject("event:fed-2026-12-09")).toEqual({ kind: "event", id: "fed-2026-12-09" });
    expect(parseSubject("world:<script>")).toBeNull();
    expect(parseSubject("event:../x")).toBeNull();
    expect(parseSubject("market:SOL")).toBeNull();
    expect(parseSubject(null)).toBeNull();
  });
});

describe("worldBrief: a round against the trader's book", () => {
  it("reads the odds move, the exposure, the modeled liq odds and sizes Down as the hedge for a long", () => {
    const p = solLong20x();
    const b = worldBrief({ view: round(), now: NOW, positions: [p] });
    const facts = Object.fromEntries(b.facts.map((f) => [f.label, f]));
    expect(facts["World odds, Up"].value).toBe("61% (+11 pts since the open)");
    expect(facts["Your SOL on Phoenix"].value).toMatch(/^Long \$10,000 · up to 20×$/);
    const liq = facts["Liq odds before this round closes"];
    expect(liq.modeled).toBe(true);
    // The same engine as every other surface: the quiet touch over the 40 minutes left.
    const w = windowOdds(p, 40);
    expect(liq.value).toBe(`${(w.odds * 100).toFixed(1)}%`);
    expect(b.hedge.verdict).toBe("hedges");
    expect(b.hedge.buy).toBe("Down");
    expect(b.hedge.payoutUsd).toBeGreaterThan(0);
    expect(b.hedge.payoutUsd).toBeLessThanOrEqual(p.collateral);
    expect(b.hedge.costUsd).toBeCloseTo(b.hedge.payoutUsd! * 0.4, 2);
    expect(b.risks.join(" ")).toMatch(/direction only/);
    expect(b.sources.map((s) => s.label)).toContain("Your Phoenix positions (on-chain)");
  });

  it("sizes Up for a short, and says so plainly when the trader holds none of the asset or is signed out", () => {
    const short = worldBrief({ view: round(), now: NOW, positions: [solLong20x({ side: "short" })] });
    expect(short.hedge.buy).toBe("Up");
    expect(short.hedge.costUsd).toBeCloseTo(short.hedge.payoutUsd! * 0.62, 2);
    const none = worldBrief({ view: round(), now: NOW, positions: [solLong20x({ symbol: "BTC" })] });
    expect(none.hedge).toMatchObject({ verdict: "no-position", buy: null });
    expect(none.hedge.note).toMatch(/You hold no SOL on Phoenix/);
    const out = worldBrief({ view: round(), now: NOW, positions: null });
    expect(out.hedge.verdict).toBe("signed-out");
    expect(out.facts.some((f) => f.modeled)).toBe(false);
  });

  it("says a liquidation price is out of reach rather than printing $0 for a long under 1x", () => {
    const safe = worldBrief({ view: round(), now: NOW, positions: [solLong20x({ collateral: 20_000, leverage: 0.5 })] });
    expect(safe.facts.find((f) => f.label === "Liquidation price")?.value).toBe("Out of reach at this margin");
    const lev = worldBrief({ view: round(), now: NOW, positions: [solLong20x()] });
    expect(lev.facts.find((f) => f.label === "Liquidation price")?.value).toMatch(/^\$9\d\.\d\d$/);
  });

  it("says when the hedge costs nearly what it pays", () => {
    const sure = worldBrief({ view: round({ noAsk: 0.99, yesAsk: 0.02 }), now: NOW, positions: [solLong20x()] });
    expect(sure.hedge.verdict).toBe("hedges");
    expect(sure.hedge.note).toMatch(/At 99¢ a share, Down costs nearly what it pays/);
    expect(worldBrief({ view: round(), now: NOW, positions: [solLong20x()] }).hedge.note).not.toMatch(/nearly what it pays/);
  });

  it("matches a Fed bracket to the side of the book it hurts", () => {
    const def = { ...JOBS_TEST_EVENT, id: "fed-2026-12-09", kind: "fomc" as const, title: "FOMC decision", short: "Fed", releaseAt: Date.UTC(2026, 11, 9, 19) };
    const view = round({ kind: "event", asset: null, windowMin: null, yesLabel: "Yes", noLabel: "No", question: "50+ bps increase", title: "Fed Decision — December 2026", priceToBeat: null, braceEventId: "fed-2026-12-09", yesAsk: 0.03 });
    const event = { def, hawkish: "50+ bps increase", dovish: "No change" };
    const long = worldBrief({ view, now: NOW, positions: [solLong20x()], event });
    expect(long.hedge).toMatchObject({ verdict: "hedges", buy: "Yes on “50+ bps increase”" });
    const fed = long.facts.find((f) => f.label === "Liq odds through Fed")!;
    expect(fed.modeled).toBe(true);
    expect(fed.value).toContain("(SOL)");
    const short = worldBrief({ view, now: NOW, positions: [solLong20x({ side: "short" })], event });
    expect(short.hedge.verdict).toBe("wrong-side");
    expect(short.hedge.note).toMatch(/the hedge is Yes on “No change”/);
  });
});

describe("eventBrief: a release against the trader's book", () => {
  it("uses the engine's liq odds through the release and the World hedge when one is listed", () => {
    const p = solLong20x();
    const b = eventBrief({
      def: JOBS_TEST_EVENT,
      now: JOBS_TEST_EVENT.releaseAt - 3 * 3_600_000,
      positions: [p],
      crowd: [
        { label: "Above 150k", prob: 0.55, source: "Polymarket" },
        { label: "Below 100k", prob: 0.2, source: "Polymarket" },
      ],
      world: { hawkish: "Strong", dovish: "Weak", url: "", asks: { Strong: 0.3 } },
    });
    const q = computeLiqOdds(p, JOBS_TEST_EVENT);
    const liq = b.facts.find((f) => f.modeled)!;
    expect(liq.value.startsWith(q.withEvent * 100 < 10 ? `${(q.withEvent * 100).toFixed(1)}%` : `${Math.round(q.withEvent * 100)}%`)).toBe(true);
    expect(b.facts.find((f) => f.label.startsWith("Crowd odds"))?.value).toBe("Above 150k 55% · Below 100k 20%");
    expect(b.hedge).toMatchObject({ verdict: "hedges", buy: "Yes on “Strong” on World" });
    expect(b.risks.at(-1)).toMatch(/Brace's model, not a market price/);
  });

  it("says there is no World hedge rather than inventing one", () => {
    const b = eventBrief({ def: JOBS_TEST_EVENT, now: JOBS_TEST_EVENT.releaseAt - 3_600_000, positions: [solLong20x()], crowd: [] });
    expect(b.hedge.verdict).toBe("n/a");
    expect(b.hedge.note).toMatch(/World lists no market/);
  });
});

describe("prompt, fallback and cleanup", () => {
  it("hands the model only the computed facts, and writes an honest summary without it", () => {
    const b = worldBrief({ view: round(), now: NOW, positions: [solLong20x()] });
    const prompt = briefPrompt("SOL Up or Down · 1 hour", b);
    expect(prompt).toContain("World odds, Up: 61%");
    expect(prompt).toContain("(modeled)");
    expect(prompt).toContain("Hedge reading: hedges.");
    const text = fallbackSummary("SOL Up or Down · 1 hour", b);
    expect(text).toMatch(/^SOL Up or Down · 1 hour\. World odds, Up: 61%/);
    expect(text).toMatch(/Down hedges it: win \$/);
  });

  it("keeps the model's answer to one plain paragraph", () => {
    expect(cleanSummary("**SOL** is up\n\n# a lot\n`today`, and the rest of the sentence runs on.")).toBe("SOL is up a lot today, and the rest of the sentence runs on.");
    expect(cleanSummary("too short")).toBeNull();
    expect(cleanSummary("word ".repeat(300))!.length).toBeLessThanOrEqual(700);
  });
});
