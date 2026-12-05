import { afterEach, describe, expect, it, vi } from "vitest";
import { orderWorld, quoteWorld, submitWorld, waitWorldConfirmed, worldCoverQuote, WorldBuyError } from "./browser";
import type { WorldCoverQuote } from "./types";

const QUOTE: WorldCoverQuote = {
  state: "ok",
  kind: "hedge",
  eventId: "fed-2026-12-09",
  eventTicker: "WXFEDTARGET-26DEC",
  marketTicker: "WXFEDTARGET-26DEC-3",
  pays: "the Fed's decision is “50+ bps increase”",
  side: "yes",
  options: [],
  payUsd: 0.55,
  getUsd: 25,
  contracts: 25,
  price: 0.022,
  maxContracts: 4000,
  capped: false,
  wantedUsd: 25,
  priceImpactPct: 0.1,
  slippageBps: 100,
  quotedAt: 1_000,
  staleAt: 16_000,
  transaction: null,
  lastValidBlockHeight: null,
  url: "https://world.xyz/event/WXFEDTARGET-26DEC",
  executable: true,
  blockedReason: null,
  needsAttest: false,
};

function respond(...bodies: { status?: number; body: unknown }[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  let i = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const b = bodies[Math.min(i++, bodies.length - 1)];
    return new Response(JSON.stringify(b.body), { status: b.status ?? 200 });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("World browser contract", () => {
  it("maps a World quote onto the ticket's CoverQuote: premium in, payout out", () => {
    const c = worldCoverQuote(QUOTE);
    expect(c).toMatchObject({ venue: "World", premium: 0.55, payout: 25, contracts: 25, executable: true, expiresAt: 16_000 });
    expect(c.title).toBe("Pay $0.55 to get $25.00 back if the Fed's decision is “50+ bps increase”.");
  });

  it("quotes through Brace's route only, and passes World's refusals through as results", async () => {
    const calls = respond({ body: { state: "unavailable", reason: "World quotes unavailable: Brace's World API key is pending.", fallback: null } });
    const r = await quoteWorld({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 });
    expect(r.state).toBe("unavailable");
    expect(calls[0].url).toBe("/api/world/quote");
    expect(JSON.parse(String(calls[0].init?.body))).not.toHaveProperty("wallet");
  });

  it("throws a readable error when Brace's route fails without a result", async () => {
    respond({ status: 400, body: { error: "payoutUsd must be between 1 and 250000.", code: "bad-request" } });
    await expect(quoteWorld({ kind: "hedge", eventId: "x", side: "long", payoutUsd: 0 })).rejects.toThrow(/payoutUsd/);
  });

  it("refuses the order when World moved, carrying the fresh quote", async () => {
    respond({ status: 409, body: { ...QUOTE, getUsd: 20, error: "World now pays $20.00, less than the $25.00 you accepted. Check the new quote.", code: "moved" } });
    const err = await orderWorld({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, "W", QUOTE).catch((e) => e);
    expect(err).toBeInstanceOf(WorldBuyError);
    expect(err.code).toBe("moved");
    expect(err.message).toMatch(/less than/);
    expect(err.fresh?.state).toBe("ok");
  });

  it("returns Lander's signature, or says the send failed", async () => {
    respond({ body: { signature: "SIG" } });
    await expect(submitWorld("AAAA", "W")).resolves.toBe("SIG");
    respond({ status: 502, body: { error: "World's Lander did not accept the transaction.", code: "send-failed" } });
    await expect(submitWorld("AAAA", "W")).rejects.toMatchObject({ code: "send-failed" });
  });

  it("polls confirmation until it settles and links Solscan", async () => {
    vi.useFakeTimers();
    respond({ body: { state: "pending" } }, { body: { state: "confirmed" } });
    const p = waitWorldConfirmed("SIG", 123, { timeoutMs: 10_000 });
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(p).resolves.toEqual({ state: "confirmed", error: null, explorer: "https://solscan.io/tx/SIG" });
    vi.useRealTimers();
  });
});
