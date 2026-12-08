import {
  AccountRole,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  generateKeyPair,
  getAddressFromPublicKey,
  getBase64EncodedWireTransaction,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  address,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { Who } from "@/lib/markets/service";
import { FED_EVENT, HISTORY, ORDER, ORDERBOOK, POSITIONS, SOL_ROUNDS, worldMock } from "./__fixtures__/world";
import { worldConfig } from "./config";
import { WorldClient, WorldError } from "./client";
import { worldCover } from "./cover";
import { pickRound, updownAsset, worldEventFor } from "./events";
import { defaultBracket, isStale, payLine, quoteAge, sizeCover } from "./hedge";
import { confirmOnce, inspectWorldSigned, LandError, ORDER_TOKEN_TTL_MS, orderToken } from "./land";
import { parseCoverRequest } from "./route";
import { hawkishRank, midOf, parseEvent, parseEventHistory, parseOrder, parsePositions } from "./parse";
import type { WorldCoverQuote, WorldCoverRefusal } from "./types";

const KEY = { WORLD_API_KEY: "test-key" };
const IN_OK: Who = { ipCountry: "IN", attestedCountry: "IN" };
const FED_AT = Date.UTC(2026, 11, 9, 19, 0);
const NOW = Date.UTC(2026, 11, 7, 12, 0);

const client = (routes: Parameters<typeof worldMock>[0] = [], env: Record<string, string> = KEY) => {
  const m = worldMock(routes);
  return { m, c: new WorldClient({ config: worldConfig(env), fetchImpl: m.fetch, sleep: async () => {} }) };
};

const fedRoutes = (orderIn = 0.55, orderOut = 25, askQty = 4000): [RegExp, number, unknown][] => [
  [/\/api\/v1\/event\/WXFEDTARGET-26DEC\?/, 200, FED_EVENT],
  [/\/orderbook$/, 200, ORDERBOOK(askQty)],
  [/quote-api\.world\.xyz\/order\?/, 200, ORDER(orderIn, orderOut)],
];

describe("world config", () => {
  it("is unavailable without a key and names why", () => {
    const c = worldConfig({});
    expect(c.configured).toBe(false);
    expect(c.reason).toMatch(/World quotes are off on this deployment/);
  });
  it("is live with a key, off with BRACE_WORLD=0", () => {
    expect(worldConfig(KEY).configured).toBe(true);
    expect(worldConfig({ ...KEY, BRACE_WORLD: "0" }).configured).toBe(false);
  });
  it("refuses World's workers.dev proxies and plain http", () => {
    expect(() => worldConfig({ ...KEY, WORLD_API_URL: "https://world-api.example.workers.dev" })).toThrow(/workers\.dev/);
    expect(() => worldConfig({ ...KEY, WORLD_QUOTE_URL: "http://quote-api.world.xyz" })).toThrow(/https/);
  });
});

describe("world parse", () => {
  it("reads string prices, Fp amounts, second timestamps and CASH mints", () => {
    const e = parseEvent(FED_EVENT);
    expect(e.ticker).toBe("WXFEDTARGET-26DEC");
    expect(e.strikeAt).toBe(FED_AT);
    expect(e.openInterestUsd).toBeCloseTo(3100.25);
    // Ordered dovish → hawkish, whatever World's listing order.
    expect(e.markets.map((m) => m.label)).toEqual(["50+ bps cut", "25 bps cut", "No change", "25 bps increase", "50+ bps increase"]);
    const hike = e.markets[3];
    expect(hike.prob).toBeCloseTo(0.96);
    expect(hike.volumeUsd).toBeCloseTo(912.5);
    expect(hike.yesMint).toMatch(/^YesMint1/);
    expect(hike.closeTime).toBe(FED_AT);
  });
  it("treats a one-sided book as that side's price", () => {
    expect(midOf({ yesBid: null, yesAsk: 0.005, noBid: null, noAsk: null })).toBe(0.005);
    expect(midOf({ yesBid: null, yesAsk: null, noBid: 0.9, noAsk: null })).toBeCloseTo(0.1);
    expect(midOf({ yesBid: null, yesAsk: null, noBid: null, noAsk: null })).toBeNull();
  });
  it("ranks bracket labels dovish to hawkish", () => {
    const ranks = ["50+ bps cut", "25 bps cut", "No change", "25 bps increase", "50+ bps increase"].map(hawkishRank);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });
  it("reads positions in 6-decimal base units and drops dust", () => {
    const [p, ...rest] = parsePositions(POSITIONS);
    expect(rest).toHaveLength(0);
    expect(p.contracts).toBe(25);
    expect(p.costUsd).toBeCloseTo(0.55);
    expect(p.valueUsd).toBeCloseTo(0.4625);
    expect(p.pnlUsd).toBeCloseTo(-0.0875);
  });
  it("reads percentage history and order amounts", () => {
    expect(parseEventHistory(HISTORY).series[0].points).toHaveLength(2);
    const o = parseOrder(ORDER(0.55, 25, "AAAA"));
    expect(o).toMatchObject({ inAmount: 0.55, outAmount: 25, transaction: "AAAA", lastValidBlockHeight: 456 });
  });
});

describe("world client", () => {
  it("makes no network call without a key", async () => {
    const { m, c } = client(fedRoutes(), {});
    await expect(c.event("WXFEDTARGET-26DEC")).rejects.toMatchObject({ code: "unavailable" });
    await expect(c.order({ outputMint: "x", spendUsd: 1 })).rejects.toBeInstanceOf(WorldError);
    expect(m.calls).toHaveLength(0);
  });
  it("sends the key as x-api-key to the documented paths", async () => {
    const { m, c } = client(fedRoutes());
    await c.event("WXFEDTARGET-26DEC");
    expect(m.calls[0].url).toBe("https://api.world.xyz/api/v1/event/WXFEDTARGET-26DEC?withNestedMarkets=true");
    expect(m.calls[0].headers["x-api-key"]).toBe("test-key");
    // Cached: a second read is free.
    await c.event("WXFEDTARGET-26DEC");
    expect(m.calls).toHaveLength(1);
  });
  it("asks the Order API in USDC base units with World's documented flags", async () => {
    const { m, c } = client(fedRoutes());
    const o = await c.order({ outputMint: "YesMint3", spendUsd: 0.55, userPublicKey: "Wallet1111111111111111111111111111111111111" });
    expect(o.outAmount).toBe(25);
    const u = new URL(m.calls[0].url);
    expect(u.pathname).toBe("/order");
    expect(u.searchParams.get("amount")).toBe("550000");
    expect(u.searchParams.get("inputMint")).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(u.searchParams.get("dynamicComputeUnitLimit")).toBe("true");
    expect(u.searchParams.get("prioritizationFeeLamports")).toBe("auto");
    expect(u.searchParams.get("userPublicKey")).toMatch(/^Wallet/);
  });
  it("turns World's refusal codes into words", async () => {
    const { c } = client([[/\/order\?/, 403, { code: "wallet_restricted", msg: "restricted" }]]);
    await expect(c.order({ outputMint: "m", spendUsd: 1 })).rejects.toMatchObject({ code: "restricted", upstreamCode: "wallet_restricted" });
    const { c: c2 } = client([[/\/order\?/, 400, { code: "route_not_found", msg: "no route" }]]);
    await expect(c2.order({ outputMint: "m", spendUsd: 1 })).rejects.toMatchObject({ code: "no-route" });
    const { c: c3 } = client([[/\/event\//, 403, { code: "forbidden", msg: "bad key" }]]);
    await expect(c3.event("WXFEDTARGET-26DEC")).rejects.toMatchObject({ code: "auth" });
  });
  it("retries a 503 on the Order API, then succeeds", async () => {
    const { m, c } = client(fedRoutes());
    let n = 0;
    const flaky = (async (u: string, i?: RequestInit) => (n++ === 0 ? new Response("{}", { status: 503 }) : m.fetch(u, i))) as typeof fetch;
    const c2 = new WorldClient({ config: c.config, fetchImpl: flaky, sleep: async () => {} });
    await expect(c2.order({ outputMint: "m", spendUsd: 1 })).resolves.toMatchObject({ outAmount: 25 });
    expect(n).toBe(2);
  });
  it("lands through Lander with skipPreflight and returns the signature", async () => {
    const { m, c } = client([[/lander\.world\.xyz/, 200, { jsonrpc: "2.0", id: 1, result: "5igSig" }]]);
    await expect(c.land("AQID")).resolves.toBe("5igSig");
    const body = JSON.parse(m.calls[0].body ?? "{}");
    expect(body.method).toBe("sendTransaction");
    expect(body.params[1]).toMatchObject({ encoding: "base64", skipPreflight: true });
    const { c: c2 } = client([[/lander/, 200, { jsonrpc: "2.0", id: 1, error: { code: -32002, message: "simulation failed" } }]]);
    await expect(c2.land("AQID")).rejects.toMatchObject({ code: "send-failed" });
  });
});

describe("hedge arithmetic", () => {
  const fed = parseEvent(FED_EVENT).markets;
  it("a long hedges the hawkish tail, a short hedges no change", () => {
    expect(defaultBracket(fed, "long")?.label).toBe("50+ bps increase");
    expect(defaultBracket(fed, "short")?.label).toBe("No change");
  });
  it("sizes the payout to the margin at risk, capped at the book", () => {
    expect(sizeCover(25, 0.022, null)).toEqual({ contracts: 25, spendUsd: 0.55, capped: false });
    expect(sizeCover(25, 0.022, 10)).toEqual({ contracts: 10, spendUsd: 0.22, capped: true });
    expect(sizeCover(25, 0.022, 0)).toBeNull();
    expect(sizeCover(0, 0.5, null)).toBeNull();
  });
  it("says the hedge in money", () => {
    expect(payLine(0.55, 25, "the Fed hikes 50+ bps")).toBe("Pay $0.55 to get $25.00 back if the Fed hikes 50+ bps.");
    expect(quoteAge(1_000, 4_200)).toBe(3);
    expect(isStale(10, 10)).toBe(true);
  });
  it("maps events and assets", () => {
    expect(worldEventFor("fed-2026-12-09")?.ticker).toBe("WXFEDTARGET-26DEC");
    expect(worldEventFor("fed-2027-01-27")?.ticker).toBe("WXFEDTARGET-27JAN");
    expect(worldEventFor("cpi-2026-12-10")).toBeNull();
    expect(updownAsset("SOL-PERP")).toBe("SOL");
    expect(updownAsset("AVGO")).toBeNull();
  });
  it("picks the hourly round that holds the reaction", () => {
    const at = Date.UTC(2026, 11, 10, 13, 30);
    const h = Date.UTC(2026, 11, 10, 13, 0);
    const rounds = [
      { openTime: h - 3_600_000, closeTime: h, status: "active", id: 1 },
      { openTime: h, closeTime: h + 3_600_000, status: "active", id: 2 },
    ];
    expect(pickRound(rounds, at)?.id).toBe(2);
    // A round closing at the release holds none of it.
    expect(pickRound(rounds, h)?.id).toBe(2);
    expect(pickRound([rounds[0]], h)).toBeNull();
  });
});

describe("world cover request", () => {
  const base = { kind: "updown", side: "long", eventId: "world-sol-15", market: "WXSOL15M-26DEC081400-15" };
  it("takes a spend in dollars instead of a payout, and the outcome to buy", () => {
    expect(parseCoverRequest({ ...base, spendUsd: 12.345 }, { wallet: false })).toMatchObject({ spendUsd: 12.35, payoutUsd: 12.345 });
    expect(parseCoverRequest({ ...base, spendUsd: 5, payoutUsd: 9, outcome: "no" }, { wallet: false })).toMatchObject({ spendUsd: 5, payoutUsd: 9, outcome: "no" });
    expect(parseCoverRequest({ ...base, payoutUsd: 25 }, { wallet: false })).not.toHaveProperty("spendUsd");
  });
  it("refuses spends outside $1–$25,000 and unknown outcomes", () => {
    expect(() => parseCoverRequest({ ...base, spendUsd: 0.5 }, { wallet: false })).toThrow(/spendUsd/);
    expect(() => parseCoverRequest({ ...base, spendUsd: 25_001 }, { wallet: false })).toThrow(/spendUsd/);
    expect(() => parseCoverRequest({ ...base, spendUsd: "lots" }, { wallet: false })).toThrow(/spendUsd/);
    expect(() => parseCoverRequest({ ...base, spendUsd: 5, outcome: "maybe" }, { wallet: false })).toThrow(/outcome/);
  });
});

describe("world cover", () => {
  it("without a key: unavailable, with a deep link naming the bracket", async () => {
    const { m, c } = client(fedRoutes(), {});
    const r = (await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, IN_OK, c, { now: NOW })) as WorldCoverRefusal;
    expect(r.state).toBe("unavailable");
    expect(r.reason).toMatch(/World quotes are off on this deployment/);
    expect(r.fallback?.url).toBe("https://world.xyz/event/WXFEDTARGET-26DEC");
    expect(r.fallback?.label).toMatch(/50\+ bps increase/);
    expect(m.calls).toHaveLength(0);
  });
  it("a restricted region gets no quote and no link", async () => {
    const { m, c } = client(fedRoutes());
    const r = await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, { ipCountry: "US", attestedCountry: null }, c, { now: NOW });
    expect(r).toMatchObject({ state: "restricted", fallback: null });
    expect(m.calls).toHaveLength(0);
  });
  it("prices the hawkish hedge for a long: pay $0.55, get $25", async () => {
    const { c } = client(fedRoutes());
    const r = (await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, IN_OK, c, { now: NOW })) as WorldCoverQuote;
    expect(r.state).toBe("ok");
    expect(r.marketTicker).toBe("WXFEDTARGET-26DEC-3");
    expect(r.pays).toMatch(/50\+ bps increase/);
    expect(r).toMatchObject({ payUsd: 0.55, getUsd: 25, maxContracts: 4000, capped: false, executable: true, transaction: null });
    expect(r.staleAt - r.quotedAt).toBe(15_000);
    expect(r.options.map((o) => o.label)).toContain("No change");
  });
  it("asks for the residence confirmation before it can buy", async () => {
    const { c } = client(fedRoutes());
    const r = (await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "short", payoutUsd: 25 }, { ipCountry: "IN", attestedCountry: null }, c, { now: NOW })) as WorldCoverQuote;
    expect(r.state).toBe("ok");
    expect(r.marketTicker).toBe("WXFEDTARGET-26DEC-2");
    expect(r).toMatchObject({ executable: false, needsAttest: true });
  });
  it("caps at the top of the book and says so", async () => {
    const { m, c } = client(fedRoutes(0.22, 10, 10));
    const r = (await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, IN_OK, c, { now: NOW })) as WorldCoverQuote;
    expect(r).toMatchObject({ capped: true, getUsd: 10, wantedUsd: 25 });
    expect(new URL(m.calls.find((x) => x.url.includes("/order?"))!.url).searchParams.get("amount")).toBe("220000");
  });
  it("the market view's ticket sizes by spend: the dollar amount goes to World as is, past the top of the book", async () => {
    const { m, c } = client(fedRoutes(50, 2000, 10));
    const r = (await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", market: "WXFEDTARGET-26DEC-3", payoutUsd: 50, spendUsd: 50 }, IN_OK, c, { now: NOW })) as WorldCoverQuote;
    expect(r).toMatchObject({ state: "ok", capped: false, payUsd: 50, getUsd: 2000, side: "yes" });
    expect(new URL(m.calls.find((x) => x.url.includes("/order?"))!.url).searchParams.get("amount")).toBe("50000000");
  });
  it("buys No on a bracket when the market view asks for it", async () => {
    const { c } = client(fedRoutes());
    const r = (await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", market: "WXFEDTARGET-26DEC-3", outcome: "no", payoutUsd: 5, spendUsd: 5 }, IN_OK, c, { now: NOW })) as WorldCoverQuote;
    expect(r).toMatchObject({ state: "ok", side: "no", marketTicker: "WXFEDTARGET-26DEC-3" });
    expect(r.pays).toMatch(/is not “50\+ bps increase”/);
  });
  it("returns the unsigned transaction only when a wallet asks", async () => {
    const { c } = client([[/\/order\?/, 200, ORDER(0.55, 25, "BASE64TX")], ...fedRoutes()]);
    const r = (await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25, wallet: "Wallet1111111111111111111111111111111111111" }, IN_OK, c, { now: NOW })) as WorldCoverQuote;
    expect(r.transaction).toBe("BASE64TX");
    expect(r.lastValidBlockHeight).toBe(456);
  });
  it("a World refusal becomes a disabled state, not an error page", async () => {
    const { c } = client([[/\/order\?/, 400, { code: "route_not_found", msg: "" }], ...fedRoutes()]);
    const r = await worldCover({ kind: "hedge", eventId: "fed-2026-12-09", side: "long", payoutUsd: 25 }, IN_OK, c, { now: NOW });
    expect(r).toMatchObject({ state: "refused", reason: expect.stringMatching(/No World liquidity/) });
  });
  it("CPI has no World hedge", async () => {
    const { c } = client(fedRoutes());
    const r = await worldCover({ kind: "hedge", eventId: "cpi-2026-12-10", side: "long", payoutUsd: 25 }, IN_OK, c, { now: NOW });
    expect(r).toMatchObject({ state: "no-market" });
  });
  it("Floor buys the Down round over the release for a long", async () => {
    const at = Date.UTC(2026, 11, 10, 13, 30);
    const { m, c } = client([
      [/\/api\/v1\/events\?/, 200, SOL_ROUNDS(at)],
      [/\/orderbook$/, 200, ORDERBOOK(500)],
      [/\/order\?/, 200, ORDER(12.75, 25)],
    ]);
    const r = (await worldCover({ kind: "floor", eventId: "cpi-2026-12-10", side: "long", symbol: "SOL-PERP", payoutUsd: 25 }, IN_OK, c, { now: NOW })) as WorldCoverQuote;
    expect(r.state).toBe("ok");
    expect(r.side).toBe("no");
    expect(r.marketTicker).toBe("WXSOL60M-R2-1");
    expect(r.pays).toMatch(/SOL closes the 8:00\s?AM–9:00\s?AM ET hour below/);
    expect(new URL(m.calls[0].url).searchParams.get("seriesTicker")).toBe("WXSOL60M");
    // A short buys Up.
    const s = (await worldCover({ kind: "floor", eventId: "cpi-2026-12-10", side: "short", symbol: "SOL", payoutUsd: 25 }, IN_OK, c, { now: NOW })) as WorldCoverQuote;
    expect(s.side).toBe("yes");
  });
  it("Floor with no round listed says so", async () => {
    const { c } = client([[/\/api\/v1\/events\?/, 200, { events: [] }]]);
    const r = await worldCover({ kind: "floor", eventId: "cpi-2026-12-10", side: "long", symbol: "SOL", payoutUsd: 25 }, IN_OK, c, { now: NOW });
    expect(r).toMatchObject({ state: "no-market", reason: expect.stringMatching(/No World market for this window/) });
    const r2 = await worldCover({ kind: "floor", eventId: "cpi-2026-12-10", side: "long", symbol: "AVGO", payoutUsd: 25 }, IN_OK, c, { now: NOW });
    expect(r2).toMatchObject({ state: "no-market", reason: "No World market for this window." });
  });
});

describe("landing", () => {
  async function partlySigned(memo = [104, 105]) {
    const user = await generateKeyPair();
    const worldSigner = await generateKeyPair();
    const userAddr = await getAddressFromPublicKey(user.publicKey);
    const worldAddr = await getAddressFromPublicKey(worldSigner.publicKey);
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(userAddr, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash("11111111111111111111111111111111"), lastValidBlockHeight: 10n }, m),
      (m) =>
        appendTransactionMessageInstruction(
          { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), accounts: [{ address: worldAddr, role: AccountRole.READONLY_SIGNER }], data: new Uint8Array(memo) },
          m,
        ),
    );
    const tx = compileTransaction(msg);
    const signed = await partiallySignTransaction([user], tx);
    return { userAddr, worldAddr, b64: getBase64EncodedWireTransaction(signed), unsigned: getBase64EncodedWireTransaction(tx) };
  }

  it("accepts the order Brace issued, signed by its wallet, with World's slot empty", async () => {
    const t = await partlySigned();
    const r = await inspectWorldSigned(t.b64, t.userAddr, orderToken(t.unsigned, t.userAddr));
    expect(r.missing).toBe(1);
    expect(r.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/);
  });
  it("refuses a transaction the wallet did not sign, or for another wallet", async () => {
    const t = await partlySigned();
    const token = orderToken(t.unsigned, t.userAddr);
    await expect(inspectWorldSigned(t.unsigned, t.userAddr, token)).rejects.toThrow(/did not sign/);
    await expect(inspectWorldSigned(t.b64, t.worldAddr, orderToken(t.unsigned, t.worldAddr))).rejects.toThrow(/did not sign/);
    const other = "So11111111111111111111111111111111111111112";
    await expect(inspectWorldSigned(t.b64, other, orderToken(t.unsigned, other))).rejects.toThrow(/not for your wallet/);
    await expect(inspectWorldSigned("not base64!", t.userAddr, token)).rejects.toThrow(LandError);
  });
  it("relays only what /order issued: no token, another wallet's token, another message, or an expired one", async () => {
    const t = await partlySigned();
    const token = orderToken(t.unsigned, t.userAddr, 1_000);
    await expect(inspectWorldSigned(t.b64, t.userAddr, "x.y.z", 1_000)).rejects.toThrow(/not one Brace issued/);
    await expect(inspectWorldSigned(t.b64, t.userAddr, orderToken(t.unsigned, t.worldAddr, 1_000), 1_000)).rejects.toThrow(/not one Brace issued/);
    const [exp, , mac] = token.split(".");
    await expect(inspectWorldSigned(t.b64, t.userAddr, `${exp}.AAAA.${mac}`, 1_000)).rejects.toThrow(/not one Brace issued/);
    const u = await partlySigned([1, 2, 3]);
    await expect(inspectWorldSigned(u.b64, u.userAddr, orderToken(t.unsigned, u.userAddr, 1_000), 1_000)).rejects.toThrow(/not the order World built/);
    await expect(inspectWorldSigned(t.b64, t.userAddr, token, 1_000 + ORDER_TOKEN_TTL_MS)).rejects.toThrow(/expired/);
    await expect(inspectWorldSigned(t.b64, t.userAddr, token, 1_000 + ORDER_TOKEN_TTL_MS - 1)).resolves.toMatchObject({ missing: 1 });
  });
  it("refuses a signature that does not verify against the wallet", async () => {
    const t = await partlySigned();
    const wire = Uint8Array.from(Buffer.from(t.b64, "base64"));
    wire[1] ^= 0xff; // the wallet (fee payer) signs first
    const forged = Buffer.from(wire).toString("base64");
    await expect(inspectWorldSigned(forged, t.userAddr, orderToken(t.unsigned, t.userAddr))).rejects.toThrow(/does not verify/);
  });
  it("confirms, fails in words, or expires by block height", async () => {
    const rpc = (status: unknown, height = 100) => ({
      call: async (method: string) => (method === "getSignatureStatuses" ? { value: [status] } : height),
      latestBlockhash: async () => ({ blockhash: "x", lastValidBlockHeight: 1n }),
      priorityFee: async () => 0,
    }) as never;
    await expect(confirmOnce(rpc({ slot: 5, err: null, confirmationStatus: "confirmed" }), "sig", 200)).resolves.toMatchObject({ state: "confirmed", slot: 5 });
    await expect(confirmOnce(rpc({ slot: 5, err: { InstructionError: [2, { Custom: 6001 }] }, confirmationStatus: "processed" }), "sig", 200)).resolves.toMatchObject({ state: "failed" });
    await expect(confirmOnce(rpc(null, 300), "sig", 200)).resolves.toMatchObject({ state: "expired" });
    // It lands between the two reads: the height is read first, so the status read sees it.
    let landed = false;
    const racing = {
      call: async (method: string) => {
        if (method === "getBlockHeight") {
          landed = true;
          return 300;
        }
        return { value: [landed ? { slot: 9, err: null, confirmationStatus: "confirmed" } : null] };
      },
      latestBlockhash: async () => ({ blockhash: "x", lastValidBlockHeight: 1n }),
      priorityFee: async () => 0,
    } as never;
    await expect(confirmOnce(racing, "sig", 200)).resolves.toMatchObject({ state: "confirmed", slot: 9 });
    // A failing height read never hides a confirmed status.
    const noHeight = {
      call: async (method: string) => {
        if (method === "getBlockHeight") throw new Error("RPC down");
        return { value: [{ slot: 4, err: null, confirmationStatus: "confirmed" }] };
      },
      latestBlockhash: async () => ({ blockhash: "x", lastValidBlockHeight: 1n }),
      priorityFee: async () => 0,
    } as never;
    await expect(confirmOnce(noHeight, "sig", 200)).resolves.toMatchObject({ state: "confirmed", slot: 4 });
    // Already in a block (processed): it cannot expire, whatever the height says.
    await expect(confirmOnce(rpc({ slot: 5, err: null, confirmationStatus: "processed" }, 300), "sig", 200)).resolves.toMatchObject({ state: "pending" });
    await expect(confirmOnce(rpc(null, 100), "sig", 200)).resolves.toMatchObject({ state: "pending" });
  });
});
