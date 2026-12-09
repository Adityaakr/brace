/**
 * Stats pipeline benchmarks: the batched writes and the reconcile against the
 * one-row-at-a-time version of the same work, on a real Postgres. Needs
 * BRACE_TEST_DATABASE_URL (a database it may use); without it only the
 * in-process cases run.
 *
 *   BRACE_TEST_DATABASE_URL=postgres://localhost:5432/brace_test pnpm bench lib/stats/stats.bench.ts
 */
import { expect, it, vi } from "vitest";
import { measure, report } from "@/lib/perf/bench";
import { connect, migrate } from "@/lib/receipts/store-pg";
import type { RpcClient } from "@/lib/trade/server/rpc";
import { setStatsDbForTests } from "./db";
import { count, flushCounters, resetCountersForTests } from "./counters";
import { insertEvents, parseBeacon, type EventRow } from "./events";
import { resetStatsMemo, statsReport } from "./query";
import { reconcileStats } from "./reconcile";

const URL_ = process.env.BRACE_TEST_DATABASE_URL;
const SCHEMA = "t_stats_bench";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const ctx = { userAgent: CHROME, country: "US", selfHosts: new Set(["bracemarkets.com"]), now: Date.now() };
const beacon = {
  v: "abcdef0123456789",
  s: "sess0123456789",
  e: Array.from({ length: 25 }, (_, i) => ({ n: i % 5 ? "pageview" : "ticket_open", p: `/trade/SOL?x=${i}`, r: "https://x.com/post", u: { source: "x" }, x: { market: "SOL", action: "buy" } })),
};

async function time(fn: () => Promise<unknown>, runs: number) {
  for (let i = 0; i < 3; i++) await fn();
  const s: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    s.push(performance.now() - t0);
  }
  s.sort((a, b) => a - b);
  return { p50: s[Math.floor(runs / 2)]!, mean: s.reduce((a, b) => a + b, 0) / runs };
}

const b58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const sigOf = (n: number) => "5".repeat(80) + [...n.toString(36).padStart(8, "0")].map((c) => b58[parseInt(c, 36) % 58]).join("");
const walletOf = (n: number) => "W" + [...n.toString(36).padStart(42, "0")].map((c) => b58[parseInt(c, 36) % 58]).join("");

it("stats pipeline benchmarks", { timeout: 600_000 }, async () => {
  const lines: string[] = [];
  lines.push(report([measure("parseBeacon (25 events, whitelist, hash)", () => parseBeacon(beacon, ctx), { calls: 2000 })]));

  // Counting an API call: in memory, flushed later in one statement.
  resetCountersForTests(null);
  lines.push(report([measure("count() per API call (in memory)", () => count("api", "v1/odds", 1, 12), { calls: 100_000 })]));
  resetCountersForTests(undefined, true);

  if (!URL_) {
    console.log("\n" + lines.join("\n\n") + "\n\n(BRACE_TEST_DATABASE_URL unset: database cases skipped)");
    return;
  }
  const sql = await connect(URL_, { max: 4, searchPath: SCHEMA });
  try {
    await sql`DROP SCHEMA IF EXISTS ${sql(SCHEMA)} CASCADE`;
    await sql`CREATE SCHEMA ${sql(SCHEMA)}`;
    await migrate(sql);
    const rows = parseBeacon(beacon, ctx) as EventRow[];

    // 1. A 25-event beacon: one row per INSERT vs one multi-row INSERT.
    const perRow = await time(async () => {
      for (const r of rows) await sql`INSERT INTO brace_events ${sql(r as never)}`;
    }, 40);
    const batched = await time(() => insertEvents(rows, sql), 40);

    // 2. 1,000 API calls: an upsert per call vs counting in memory and one flush.
    const day = new Date().toISOString().slice(0, 10);
    const routes = Array.from({ length: 20 }, (_, i) => `v1/route${i}`);
    const perCall = await time(async () => {
      for (let i = 0; i < 1000; i++) {
        await sql`INSERT INTO brace_counters (day, name, key, n, ms) VALUES (${day}, 'api', ${routes[i % 20]!}, 1, 10)
          ON CONFLICT (day, name, key) DO UPDATE SET n = brace_counters.n + 1, ms = brace_counters.ms + 10`;
      }
    }, 5);
    resetCountersForTests(sql);
    const coalesced = await time(async () => {
      for (let i = 0; i < 1000; i++) count("api", routes[i % 20]!, 1, 10);
      await flushCounters();
    }, 5);

    // 3. Fill reconcile: 40 orders across 10 wallets. Phoenix calls per run, and the run's time with a 150 ms Phoenix.
    const NOW = Date.now();
    await sql`TRUNCATE brace_trades`;
    const orders = Array.from({ length: 40 }, (_, i) => ({
      signature: sigOf(i),
      at: new Date(NOW - 30 * 60_000),
      wallet: walletOf(i % 10),
      venue: "phoenix",
      kind: "order",
      market: "SOL",
      side: "buy",
      size: 1,
      price: 100,
      notional_usd: 100,
      order_type: "market",
      source: "relay",
      status: "confirmed",
    }));
    await sql`INSERT INTO brace_trades ${sql(orders as never)}`;
    let phoenixCalls = 0;
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      phoenixCalls++;
      await new Promise((r) => setTimeout(r, 150));
      const wallet = String(url).split("/trader/")[1]!.split("/")[0];
      const data = orders.filter((o) => o.wallet === wallet).map((o) => ({ signature: o.signature, timestamp: new Date(NOW - 29 * 60_000).toISOString(), baseLotsDelta: "1", price: "100", fees: "0.05" }));
      return Response.json({ data, hasMore: false, nextCursor: null });
    }) as unknown as typeof fetch;
    const rpc = { call: vi.fn(async () => ({ value: [] })) } as unknown as RpcClient;
    const t0 = performance.now();
    const rep = await reconcileStats({ rpc, phoenixApiUrl: "https://phoenix.test", now: NOW, db: sql, fetchImpl });
    const reconcileMs = performance.now() - t0;
    expect(rep?.fills.filled).toBe(40);
    const reconcileCalls = phoenixCalls;
    // The per-order version: one history read per order, in series.
    const perOrderMs = 40 * 150;

    // 4. The dashboard report over a realistic month: 50k events, 5k trades, 12k counter rows.
    await sql`TRUNCATE brace_events, brace_trades, brace_counters`;
    const visitors = 4000;
    const names: EventRow["name"][] = ["pageview", "pageview", "pageview", "wallet_connect", "ticket_open", "order_simulated", "order_signed", "order_confirmed"];
    for (let chunk = 0; chunk < 10; chunk++) {
      const evs = Array.from({ length: 5000 }, (_, j) => {
        const i = chunk * 5000 + j;
        return {
          at: new Date(NOW - (i % 30) * 86_400_000 - (i % 3600) * 1000),
          name: names[i % names.length]!,
          visitor: `v${i % visitors}`,
          session: `s${i % (visitors * 2)}`,
          wallet: i % 8 === 3 ? walletOf(i % 600) : null,
          path: ["/", "/trade/SOL", "/markets", "/receipts", "/calibration"][i % 5]!,
          ref: i % 7 ? null : "x.com",
          utm_source: null,
          utm_medium: null,
          utm_campaign: null,
          device: i % 3 ? "desktop" : "mobile",
          country: "US",
          props: null,
        };
      });
      await insertEvents(evs, sql);
    }
    const trades = Array.from({ length: 5000 }, (_, i) => ({
      signature: sigOf(100_000 + i),
      at: new Date(NOW - (i % 30) * 86_400_000),
      wallet: walletOf(i % 600),
      venue: i % 10 ? "phoenix" : "world",
      kind: i % 10 ? "order" : "world-buy",
      market: ["SOL", "BTC", "ETH", "HYPE"][i % 4]!,
      side: "buy",
      size: 1,
      price: 100,
      notional_usd: 100 + i,
      order_type: "market",
      source: "relay",
      status: "confirmed",
      filled_notional_usd: 100 + i,
    }));
    for (let i = 0; i < trades.length; i += 1000) await sql`INSERT INTO brace_trades ${sql(trades.slice(i, i + 1000) as never)}`;
    const counters = Array.from({ length: 12_000 }, (_, i) => ({ day: new Date(NOW - (i % 30) * 86_400_000).toISOString().slice(0, 10), name: "api", key: `r${Math.floor(i / 30)}`, n: 5, ms: 50 }));
    for (let i = 0; i < counters.length; i += 2000) await sql`INSERT INTO brace_counters ${sql(counters.slice(i, i + 2000) as never)} ON CONFLICT DO NOTHING`;
    await sql`ANALYZE`;
    const today = new Date(NOW).toISOString().slice(0, 10);
    const from = new Date(NOW - 29 * 86_400_000).toISOString().slice(0, 10);
    // Through the production path (the shared pool), so the memo applies.
    setStatsDbForTests(sql);
    const cold = await time(async () => {
      resetStatsMemo();
      await statsReport({ from, to: today }, NOW);
    }, 10);
    const warm = await time(() => statsReport({ from, to: today }, NOW), 200);
    setStatsDbForTests(undefined);

    const x = (a: number, b: number) => `${(a / b).toFixed(0)}x`;
    lines.push(
      [
        "| case | one at a time | batched | change |",
        "|---|---|---|---|",
        `| Store a 25-event beacon (p50) | ${perRow.p50.toFixed(2)} ms, 25 statements | ${batched.p50.toFixed(2)} ms, 1 statement | ${x(perRow.p50, batched.p50)} |`,
        `| Record 1,000 API calls (p50) | ${perCall.p50.toFixed(0)} ms, 1,000 upserts | ${coalesced.p50.toFixed(2)} ms, 1 upsert of 20 rows | ${x(perCall.p50, coalesced.p50)} |`,
        `| Read fills for 40 orders, 10 wallets, 150 ms Phoenix | ${perOrderMs} ms, 40 calls | ${reconcileMs.toFixed(0)} ms, ${reconcileCalls} calls | ${x(perOrderMs, reconcileMs)} |`,
        `| Dashboard report, 30 days (50k events, 5k trades) | ${cold.p50.toFixed(0)} ms (every load) | ${warm.p50 < 0.01 ? "<0.01" : warm.p50.toFixed(2)} ms (memo hit, 60 s) | one query set a minute, however many loads |`,
      ].join("\n"),
    );
    console.log("\n" + lines.join("\n\n"));
    expect(batched.p50).toBeLessThan(perRow.p50);
    expect(reconcileCalls).toBe(10);
  } finally {
    resetCountersForTests(undefined, true);
    await sql`DROP SCHEMA IF EXISTS ${sql(SCHEMA)} CASCADE`.catch(() => {});
    await sql.end({ timeout: 5 });
  }
});
