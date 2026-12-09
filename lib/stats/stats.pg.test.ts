/**
 * The stats tables against a real Postgres: trade dedupe and status rules,
 * the aggregation, the reconcile job and batched writes. Runs when
 * BRACE_TEST_DATABASE_URL names a database it may use (CI starts one;
 * locally e.g. `BRACE_TEST_DATABASE_URL=postgres://localhost:5432/brace_test pnpm test`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, migrate } from "@/lib/receipts/store-pg";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { count, flushCounters, resetCountersForTests } from "./counters";
import { insertEvents, parseBeacon } from "./events";
import { statsReport } from "./query";
import { reconcileStats } from "./reconcile";
import { recordTrade, type TradeDescriptor } from "./trades";

const URL_ = process.env.BRACE_TEST_DATABASE_URL;
const SCHEMA = "t_stats_pg";
const W1 = "BtuwY2G2cE29JvjsuHZXzTXHpRbCKrqQZ9ojULrArCye";
const W2 = "EzsR7yXitK1TBjAAH77jtdfxX3JJscYZx7CvPnaahBfA";
/** A distinct base58 signature per n (base58 has no 0, so digits map to 1–9 and A). */
const sig = (n: number) => `${"5".repeat(80)}${[...String(n).padStart(8, "0")].map((d) => "123456789A"[Number(d)]).join("")}`;
const SOL: TradeDescriptor = { venue: "phoenix", kind: "order", market: "SOL", side: "buy", size: 2, price: 100, notional: 200, orderType: "market" };
const DAY = "2026-12-09";
const at = (h: number) => new Date(`${DAY}T${String(h).padStart(2, "0")}:00:00Z`);
const NOW = Date.parse("2026-12-10T12:00:00Z");

describe.skipIf(!URL_)("stats tables (live Postgres)", () => {
  let sql: Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    sql = await connect(URL_!, { max: 4, searchPath: SCHEMA });
    await sql`DROP SCHEMA IF EXISTS ${sql(SCHEMA)} CASCADE`;
    await sql`CREATE SCHEMA ${sql(SCHEMA)}`;
    await migrate(sql);
  });
  afterAll(async () => {
    resetCountersForTests(undefined, true);
    await sql?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await sql`TRUNCATE brace_trades, brace_events, brace_counters`;
  });

  it("one row per signature: a report and the relay of one transaction, in either order", async () => {
    await recordTrade({ signature: sig(1), at: at(1), wallet: W1, source: "reported", status: "pending", bound: "fp", d: SOL }, sql);
    await recordTrade({ signature: sig(1), at: at(1), wallet: W1, source: "relay", status: "confirmed", slot: 7, d: SOL }, sql);
    await recordTrade({ signature: sig(1), at: at(1), wallet: W1, source: "reported", status: "pending", d: SOL }, sql);
    const rows = await sql`SELECT status, source, slot, bound FROM brace_trades`;
    expect(rows).toEqual([{ status: "confirmed", source: "relay", slot: "7", bound: "fp" }]);
  });

  it("never downgrades a confirmed or failed row", async () => {
    await recordTrade({ signature: sig(2), at: at(1), wallet: W1, source: "relay", status: "failed", d: SOL }, sql);
    await recordTrade({ signature: sig(2), at: at(1), wallet: W1, source: "relay", status: "confirmed", d: SOL }, sql);
    expect((await sql`SELECT status FROM brace_trades`)[0]!.status).toBe("failed");
  });

  it("the relay's record replaces an earlier report of the same signature", async () => {
    await recordTrade({ signature: sig(4), at: at(1), wallet: W2, source: "reported", status: "rejected", d: { ...SOL, notional: 1e9 } }, sql);
    await recordTrade({ signature: sig(4), at: at(1), wallet: W1, source: "relay", status: "confirmed", slot: 9, d: SOL }, sql);
    expect(await sql`SELECT wallet, notional_usd, status, source FROM brace_trades`).toEqual([{ wallet: W1, notional_usd: 200, status: "confirmed", source: "relay" }]);
  });

  it("a verified report replaces what an earlier pending report of the same signature claimed", async () => {
    await recordTrade({ signature: sig(5), at: at(1), wallet: W2, source: "reported", status: "pending", bound: "big", d: { ...SOL, notional: 1e9 } }, sql);
    await recordTrade({ signature: sig(5), at: at(1), wallet: W1, source: "reported", status: "confirmed", bound: "small", d: { ...SOL, notional: 3 } }, sql);
    expect(await sql`SELECT wallet, notional_usd, bound, status FROM brace_trades`).toEqual([{ wallet: W1, notional_usd: 3, bound: "small", status: "confirmed" }]);
    // A later pending report cannot change a verdict.
    await recordTrade({ signature: sig(5), at: at(1), wallet: W2, source: "reported", status: "pending", bound: "big", d: { ...SOL, notional: 1e9 } }, sql);
    expect((await sql`SELECT notional_usd FROM brace_trades`)[0]!.notional_usd).toBe(3);
  });

  it("parallel unverified reports cannot race past the per-wallet cap", async () => {
    const { reportTrade, resetReportLimitsForTests } = await import("./report");
    const { issueTradeTag } = await import("./trades");
    resetReportLimitsForTests();
    const saved = process.env.BRACE_ATTEST_SECRET;
    process.env.BRACE_ATTEST_SECRET = "pg-test-secret-0123456789abcdef";
    try {
      const rpc = { call: vi.fn(async () => null) } as unknown as RpcClient;
      const outs = await Promise.all(
        Array.from({ length: 12 }, (_, i) => reportTrade({ signature: sig(60 + i), record: issueTradeTag(W1, `fp${i}`, SOL) }, { rpc, db: sql, waitMs: 0, sleep: async () => {} })),
      );
      expect(outs.filter((o) => o.status === 202)).toHaveLength(5);
      expect((await sql`SELECT COUNT(*)::int AS n FROM brace_trades WHERE status = 'pending'`)[0]!.n).toBe(5);
    } finally {
      if (saved === undefined) delete process.env.BRACE_ATTEST_SECRET;
      else process.env.BRACE_ATTEST_SECRET = saved;
    }
  });

  it("a wallet with five unconfirmed reports gets no more chain reads", async () => {
    const { reportTrade, resetReportLimitsForTests } = await import("./report");
    const { issueTradeTag } = await import("./trades");
    resetReportLimitsForTests();
    const saved = process.env.BRACE_ATTEST_SECRET;
    process.env.BRACE_ATTEST_SECRET = "pg-test-secret-0123456789abcdef";
    try {
      for (let i = 0; i < 5; i++) await recordTrade({ signature: sig(30 + i), at: new Date(), wallet: W1, source: "reported", status: "pending", bound: "fp", d: SOL }, sql);
      const rpc = { call: vi.fn() } as unknown as RpcClient;
      const out = await reportTrade({ signature: sig(40), record: issueTradeTag(W1, "fp", SOL) }, { rpc, db: sql, waitMs: 0, sleep: async () => {} });
      expect(out.status).toBe(429);
      expect(rpc.call).not.toHaveBeenCalled();
    } finally {
      if (saved === undefined) delete process.env.BRACE_ATTEST_SECRET;
      else process.env.BRACE_ATTEST_SECRET = saved;
    }
  });

  it("concurrent writes of the same signature make one row", async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => recordTrade({ signature: sig(3), at: at(1), wallet: W1, source: i % 2 ? "relay" : "reported", status: "confirmed", d: SOL }, sql)));
    expect((await sql`SELECT COUNT(*)::int AS n FROM brace_trades`)[0]!.n).toBe(1);
  });

  it("aggregates volume, traffic, the funnel, usage and retention for a range", async () => {
    // Trades: two SOL orders (one filled), a World buy, a deposit, a pending report and a rejected one.
    await recordTrade({ signature: sig(10), at: at(9), wallet: W1, source: "relay", status: "confirmed", d: { ...SOL, builder: W2, builderFeeBps: 5, play: "timeout" } }, sql);
    await sql`UPDATE brace_trades SET filled_size = 2, filled_notional_usd = 201, fees_usd = 0.1 WHERE signature = ${sig(10)}`;
    await recordTrade({ signature: sig(11), at: at(10), wallet: W1, source: "reported", status: "confirmed", d: { ...SOL, notional: 50, orderType: "limit" } }, sql);
    await recordTrade({ signature: sig(12), at: at(11), wallet: W2, source: "relay", status: "confirmed", d: { venue: "world", kind: "world-buy", market: "WXFED", side: "yes", notional: 5 } }, sql);
    await recordTrade({ signature: sig(13), at: at(12), wallet: W2, source: "relay", status: "confirmed", d: { venue: "phoenix", kind: "deposit", notional: 100 } }, sql);
    await recordTrade({ signature: sig(14), at: at(13), wallet: W2, source: "reported", status: "pending", d: SOL }, sql);
    await recordTrade({ signature: sig(15), at: at(13), wallet: W2, source: "reported", status: "rejected", d: SOL }, sql);
    // Visitors: A goes all the way and fills; B connects; C only views the home page.
    const ctx = (now: number) => ({ userAgent: "Mozilla/5.0 (Macintosh) Chrome/131", country: "US", selfHosts: new Set(["bracemarkets.com"]), now });
    const t = at(9).getTime();
    const beacon = (v: string, e: unknown[]) => parseBeacon({ v, s: `${v}-session`, e }, ctx(t)) as Exclude<ReturnType<typeof parseBeacon>, string>;
    await insertEvents(
      [
        ...beacon("visitorAAAA1", [
          { n: "pageview", p: "/", r: "https://x.com/post", u: { source: "x" }, t },
          { n: "pageview", p: "/trade/SOL", t },
          { n: "wallet_connect", w: W1, t },
          { n: "ticket_open", t },
          { n: "order_simulated", t },
          { n: "order_confirmed", x: { sig: sig(10) }, t },
        ]),
        ...beacon("visitorBBBB2", [
          { n: "pageview", p: "/markets", t },
          { n: "signin", w: W2, t },
        ]),
        ...beacon("visitorCCCC3", [
          { n: "pageview", p: "/", t },
          { n: "pageview", p: "/receipts", t },
          { n: "error", x: { code: "TypeError" }, t },
        ]),
      ],
      sql,
    );
    resetCountersForTests(sql);
    const day = Date.parse(`${DAY}T10:00:00Z`);
    count("api", "ai/chat", 3, 300, day);
    count("api_error", "ai/chat 429", 1, 0, day);
    count("api", "v1/odds", 5, 50, day);
    count("api", "actions/odds", 2, 20, day);
    count("alerts", "fired", 4, 0, day);
    expect(await flushCounters()).toBe(5);

    const r = await statsReport({ from: DAY, to: DAY }, NOW, sql);
    expect(r.database).toBe(true);
    expect(r.trading.totals).toEqual({
      filledUsd: 206, // 201 filled SOL + the 5 World buy; the limit order has no fill read yet
      submittedUsd: 255,
      trades: 3,
      txs: 4,
      uniqueTraders: 2,
      builderFeesUsd: 0.1, // 201 × 5 bp
      fillsPending: 1,
      pending: 1,
    });
    expect(r.trading.byVenue.map((v) => [v.venue, v.filledUsd, v.trades])).toEqual([
      ["phoenix", 201, 2],
      ["world", 5, 1],
    ]);
    expect(r.trading.byMarket[0]).toMatchObject({ market: "SOL", filledUsd: 201, submittedUsd: 250, trades: 2 });
    expect(r.trading.byDay).toEqual([{ day: DAY, filledUsd: 206, submittedUsd: 255, trades: 3, traders: 2 }]);
    expect(r.trading.flows).toEqual({ depositsUsd: 100, deposits: 1, withdrawalsUsd: 0, withdrawals: 0 });
    expect(r.trading.byPlay).toEqual([{ play: "timeout", count: 1, notionalUsd: 200 }]);
    expect(r.trading.recent).toHaveLength(6);

    expect(r.traffic).toMatchObject({ pageviews: 5, visitors: 3, sessions: 3 });
    expect(r.traffic.referrers).toEqual([{ ref: "x.com", visitors: 1 }]);
    expect(r.traffic.campaigns).toEqual([{ source: "x", medium: null, campaign: null, visitors: 1 }]);
    expect(r.funnel.map((f) => f.visitors)).toEqual([3, 2, 2, 1, 1, 1, 1]);

    expect(r.product).toMatchObject({ aiQuestions: 2, alertsFired: 4, publicApiCalls: 5, blinkCalls: 2, receiptViews: 1 });
    expect(r.product.apiErrors).toEqual([{ route: "ai/chat", status: "429", count: 1 }]);
    expect(r.product.clientErrors).toEqual([{ code: "TypeError", count: 1 }]);
    expect(r.retention).toMatchObject({ walletsSeen: 2, newWallets: 2, returningWallets: 0, repeatTraders: 1 });

    // A day with nothing in it.
    const quiet = await statsReport({ from: "2026-11-01", to: "2026-11-02" }, NOW, sql);
    expect(quiet.trading.totals.trades).toBe(0);
    expect(quiet.funnel[0]!.visitors).toBe(0);
  });

  it("counters from two flushes add up (instances never overwrite each other)", async () => {
    resetCountersForTests(sql);
    const day = Date.parse(`${DAY}T10:00:00Z`);
    count("api", "v1/odds", 2, 10, day);
    await flushCounters();
    count("api", "v1/odds", 3, 10, day);
    await flushCounters();
    expect(await sql`SELECT n::int, ms::int FROM brace_counters`).toEqual([{ n: 5, ms: 20 }]);
  });

  it("reconcile: confirms landed World buys, gives up on lost ones, and reads Phoenix fills in one pass per wallet", async () => {
    const recorded = new Date(NOW - 60_000);
    const old = new Date(NOW - 20 * 60_000);
    await recordTrade({ signature: sig(20), at: recorded, wallet: W2, source: "relay", status: "pending", d: { venue: "world", kind: "world-buy", notional: 5 } }, sql);
    await recordTrade({ signature: sig(21), at: old, wallet: W2, source: "relay", status: "pending", d: { venue: "world", kind: "world-buy", notional: 5 } }, sql);
    await sql`UPDATE brace_trades SET recorded_at = ${old} WHERE signature = ${sig(21)}`;
    await recordTrade({ signature: sig(22), at: new Date(NOW - 30 * 60_000), wallet: W1, source: "relay", status: "confirmed", d: SOL }, sql);
    await recordTrade({ signature: sig(23), at: new Date(NOW - 30 * 60_000), wallet: W1, source: "relay", status: "confirmed", d: { ...SOL, orderType: "limit" } }, sql);

    const rpc = {
      call: vi.fn(async (method: string, params: unknown[]) => {
        expect(method).toBe("getSignatureStatuses");
        const sigs = params[0] as string[];
        return { value: sigs.map((s) => (s === sig(20) ? { slot: 99, err: null, confirmationStatus: "finalized" } : null)) };
      }),
    } as unknown as RpcClient;
    const fetches: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      fetches.push(String(url));
      return Response.json({
        data: [
          { signature: sig(22), timestamp: new Date(NOW - 29 * 60_000).toISOString(), baseLotsDelta: "1.5", price: "100", fees: "0.05" },
          { signature: sig(22), timestamp: new Date(NOW - 29 * 60_000).toISOString(), baseLotsDelta: "0.5", price: "102", fees: "0.02" },
          { signature: "someone-else", timestamp: new Date(NOW - 40 * 60_000).toISOString(), baseLotsDelta: "-1", price: "99", fees: "0" },
        ],
        hasMore: false,
        nextCursor: null,
      });
    }) as unknown as typeof fetch;

    const rep = await reconcileStats({ rpc, phoenixApiUrl: "https://phoenix.test", now: NOW, db: sql, fetchImpl });
    expect(rep).toMatchObject({ ok: true, pending: { checked: 2, confirmed: 1, failed: 1 }, fills: { orders: 2, wallets: 1, filled: 1, closedEmpty: 1, phoenixCalls: 1 } });
    expect(fetches).toEqual([`https://phoenix.test/v1/trader/${W1}/trades-history?limit=100`]);
    const rows = await sql`SELECT signature, status, slot, filled_size, filled_notional_usd, fees_usd FROM brace_trades ORDER BY signature`;
    const by = Object.fromEntries(rows.map((r) => [r.signature, r]));
    expect(by[sig(20)]).toMatchObject({ status: "confirmed", slot: "99" });
    expect(by[sig(21)]).toMatchObject({ status: "failed" });
    expect(by[sig(22)]).toMatchObject({ filled_size: 2, filled_notional_usd: 201, fees_usd: 0.07 });
    expect(by[sig(23)]).toMatchObject({ filled_size: 0, filled_notional_usd: 0 });

    // A second run finds nothing to do and makes no calls.
    const again = await reconcileStats({ rpc, phoenixApiUrl: "https://phoenix.test", now: NOW, db: sql, fetchImpl });
    expect(again).toMatchObject({ pending: { checked: 0 }, fills: { orders: 0, phoenixCalls: 0 } });
    expect(fetches).toHaveLength(1);
  });

  it("a failed Phoenix read is not an attempt and never a 0 fill; the order moves to the back of the queue", async () => {
    await recordTrade({ signature: sig(50), at: new Date(NOW - 30 * 60_000), wallet: W1, source: "relay", status: "confirmed", d: SOL }, sql);
    const rpc = { call: vi.fn(async () => ({ value: [] })) } as unknown as RpcClient;
    const fetchImpl = vi.fn(async () => new Response("busy", { status: 500 })) as unknown as typeof fetch;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await reconcileStats({ rpc, phoenixApiUrl: "https://phoenix.test", now: NOW, db: sql, fetchImpl });
    err.mockRestore();
    warn.mockRestore();
    const [row] = await sql`SELECT fill_attempts::int AS n, filled_notional_usd, fill_checked_at FROM brace_trades`;
    expect(row).toMatchObject({ n: 0, filled_notional_usd: null });
    expect(row!.fill_checked_at).toBeInstanceOf(Date);
  });

  it("reconcile prunes raw events past the retention window", async () => {
    await insertEvents(
      [
        { at: new Date(NOW - 401 * 86_400_000), name: "pageview", visitor: "a", session: null, wallet: null, path: "/", ref: null, utm_source: null, utm_medium: null, utm_campaign: null, device: null, country: null, props: null },
        { at: new Date(NOW - 1_000), name: "pageview", visitor: "b", session: null, wallet: null, path: "/", ref: null, utm_source: null, utm_medium: null, utm_campaign: null, device: null, country: null, props: null },
      ],
      sql,
    );
    const rpc = { call: vi.fn() } as unknown as RpcClient;
    const rep = await reconcileStats({ rpc, phoenixApiUrl: "https://phoenix.test", now: NOW, db: sql });
    expect(rep?.pruned).toBe(1);
    expect((await sql`SELECT COUNT(*)::int AS n FROM brace_events`)[0]!.n).toBe(1);
  });
});
