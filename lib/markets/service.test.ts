import { describe, expect, it } from "vitest";
import { mockFetch } from "./__fixtures__/mock-fetch";
import { createRegistry } from "./registry";
import { eventOdds, ExecuteError, prepareExecute, quoteTickets } from "./service";
import type { QuoteRequest } from "./types";
import { BadRequest, parseExecuteRequest, parseQuoteRequest } from "./validate";

const FED = { id: "fomc-2026-12-09", kind: "fomc" as const, releaseAt: Date.UTC(2026, 11, 9, 19, 0) };
const req: QuoteRequest = {
  position: { id: "w:0:0:SOL", symbol: "SOL", side: "long", size: 152.67, markPrice: 65.5 },
  liquidationPrice: 63.5,
  event: FED,
  kinds: ["hedge"],
};
const US = { ipCountry: "US", attestedCountry: "US" };
const IN = { ipCountry: "IN", attestedCountry: "IN" };

/** Kalshi's provider is exercised with display on, as it would run only with Kalshi's written consent. */
function reg(env: Record<string, string> = {}) {
  const mf = mockFetch();
  return { r: createRegistry({ KALSHI_PUBLIC_DISPLAY: "1", ...env }, mf.fetch), mf };
}

describe("markets service", () => {
  it("never reads Kalshi by default (its terms bar public display)", async () => {
    const mf = mockFetch();
    const r = createRegistry({}, mf.fetch);
    expect(r.active().map((p) => p.id)).not.toContain("kalshi");
    expect(await eventOdds(FED, r)).toBeNull();
    expect(mf.calls.filter((u) => u.includes("kalshi"))).toEqual([]);
  });

  it("returns event odds for the slate", async () => {
    const { r } = reg();
    const odds = await eventOdds(FED, r);
    expect(odds?.venue).toBe("kalshi");
    expect(odds?.shape).toBe("categorical");
  });

  it("quotes with a per-venue gate and measured cost", async () => {
    const { r } = reg({ BRACE_WORLD: "1" });
    const res = await quoteTickets(req, IN, r);
    expect(res.tickets[0].venue).toBe("kalshi");
    expect(res.gate.kalshi.allowed).toBe(false);
    expect(res.gate.world.allowed).toBe(false); // fixture mode
    expect(res.venues.map((v) => `${v.venue}:${v.state}`)).toEqual(["kalshi:live", "world:fixture", "dflow:dormant"]);
    expect(res.cost.upstreamCalls).toBeGreaterThan(0);
  });

  it("execute: deep-links allowed users to Kalshi with a limit price", async () => {
    const { r } = reg();
    const q = await quoteTickets(req, US, r);
    const t = q.tickets[0];
    const out = await prepareExecute({ quote: req, ticketId: t.id, quotedCost: t.cost }, US, r);
    expect(out.plan.mode).toBe("external");
    if (out.plan.mode === "external") {
      expect(out.plan.url).toContain("kalshi.com/markets/kxfeddecision");
      expect(out.plan.legs[0]).toMatchObject({ ticker: "KXFEDDECISION-26DEC-H26", side: "yes" });
      expect(out.plan.legs[0].limitPrice).toBeGreaterThanOrEqual(t.legs[0].worstPrice);
    }
  });

  it("execute: blocks restricted jurisdictions", async () => {
    const { r } = reg();
    const t = (await quoteTickets(req, IN, r)).tickets[0];
    await expect(prepareExecute({ quote: req, ticketId: t.id, quotedCost: t.cost }, IN, r)).rejects.toMatchObject({
      code: "blocked",
      status: 403,
    });
  });

  it("execute: refuses when the price moved past tolerance", async () => {
    const { r } = reg();
    const t = (await quoteTickets(req, US, r)).tickets[0];
    const err = await prepareExecute({ quote: req, ticketId: t.id, quotedCost: t.cost / 2, slippageBps: 100 }, US, r).catch((e) => e);
    expect(err).toBeInstanceOf(ExecuteError);
    expect(err.code).toBe("moved");
  });

  it("execute: unknown ticket ids are refused", async () => {
    const { r } = reg();
    await expect(prepareExecute({ quote: req, ticketId: "hedge-nope", quotedCost: 1 }, US, r)).rejects.toMatchObject({ code: "not-found" });
  });
});

describe("validation", () => {
  it("accepts a well-formed quote request", () => {
    expect(parseQuoteRequest(JSON.parse(JSON.stringify(req))).position.symbol).toBe("SOL");
  });
  it("rejects bad input with a readable message", () => {
    expect(() => parseQuoteRequest({ ...req, liquidationPrice: -1 })).toThrow(BadRequest);
    expect(() => parseQuoteRequest({ ...req, position: { ...req.position, side: "up" } })).toThrow(/long or short/);
    expect(() => parseQuoteRequest({ ...req, kinds: ["moon"] })).toThrow(/kinds/);
    expect(() => parseQuoteRequest({ ...req, event: { ...FED, kind: "party" } })).toThrow(/kind/);
    expect(() => parseExecuteRequest({ quote: req, ticketId: "x", quotedCost: 1, wallet: "0xabc" })).toThrow(/base58/);
    expect(() => parseExecuteRequest({ quote: req, ticketId: "x", quotedCost: 1, slippageBps: 5000 })).toThrow(/slippage/);
  });
});

describe("cover adapter", () => {
  it("maps a ticket to brace-trade's CoverQuote with the gate's verdict", async () => {
    const { toCoverQuote } = await import("./cover");
    const { r } = reg();
    const q = await quoteTickets(req, IN, r);
    const c = toCoverQuote(q.tickets[0], q.gate.kalshi);
    expect(c).toMatchObject({ venue: "Kalshi", executable: false, premium: q.tickets[0].cost, payout: q.tickets[0].maxPayout });
    expect(c.blockedReason).toMatch(/India/);
  });
});
