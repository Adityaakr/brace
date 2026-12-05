/**
 * Brace AI's server-side costs per question, without the model: request
 * validation, the rate limiter, the tools over a full-size venue (115
 * markets, 300 calendar rows), the request the model receives, and the
 * markdown the panel parses. Tool result sizes are what each round adds to
 * the model's input, so they are reported in characters and ~tokens.
 *
 *   pnpm bench lib/ai
 */
import { describe, expect, it } from "vitest";
import type { CalendarRow } from "@/lib/calendar/types";
import { measure, report, type BenchResult } from "@/lib/perf/bench";
import { buildParams, toMessages } from "./agent";
import { aiLimiter } from "./limit";
import { parseMarkdown } from "./markdown";
import { hypotheticalOdds } from "./odds";
import { SYSTEM_PROMPT } from "./prompt";
import type { MarketLike } from "./shape";
import { Registry, runTool, TOOLS, type AiData } from "./tools";
import { parseChatRequest } from "./validate";

const NOW = Date.parse("2026-12-05T15:00:00Z");
const H = 3600_000;
const CLASSES = ["crypto", "equities", "fx", "commodities"] as const;

const markets: MarketLike[] = Array.from({ length: 115 }, (_, i) => ({
  symbol: `M${i}`,
  name: `Market ${i}`,
  assetClass: CLASSES[i % 4]!,
  mark: 10 + i,
  change24h: ((i % 13) - 6) / 100,
  oiUsd: 5_000_000 / (i + 1),
  volume24hUsd: 20_000_000 / (i + 1),
  fundingApr: 0.1,
  maxLeverage: 20 + (i % 3) * 5,
  maintenanceRate: 0.02,
  nextEvent: { id: `ev-${i % 40}`, title: `Event ${i % 40}`, releaseAt: NOW + (i % 40) * 4 * H },
  eventRisk: { jumpSd: 0.015, odds: [5, 10, 20, 25].map((l) => ({ leverage: l, long: l / 300, short: l / 320 })), safeLeverage: { long: 14, short: 14.5 } },
}));
const rows: CalendarRow[] = Array.from({ length: 300 }, (_, i) => ({
  id: `ev-${i}`,
  kind: "cpi",
  category: (["rates", "inflation", "jobs-growth", "earnings", "crypto"] as const)[i % 5]!,
  title: `Event number ${i} with a realistic title`,
  short: `E${i}`,
  at: NOW + i * 4 * H,
  timeKnown: true,
  impact: (["high", "medium", "low"] as const)[i % 3]!,
  moves: { classes: ["crypto", "equities"], symbols: [] },
  source: { name: "BLS", url: "https://www.bls.gov/schedule/news_release/cpi.htm" },
  verified: "official",
  note: "One line of context about what is priced and why it matters.",
  consensus: "3.1%",
  prior: "3.0%",
}));
const SPEC = { symbol: "M0", tiers: [{ maxLeverage: 25, maxSizeBase: 1e9, initialMarginRate: 0.04 }], maintenanceFactor: 0.5 };
const data: AiData = {
  calendar: async (from, to) => rows.filter((r) => r.at >= from && r.at <= to),
  markets: async () => markets,
  event: async () => null,
  crowd: async () => null,
  odds: async () => hypotheticalOdds(SPEC, "long", 20, null),
  book: async () => null,
};

async function measureAsync(name: string, fn: () => Promise<unknown>, calls = 300): Promise<BenchResult> {
  for (let i = 0; i < 30; i++) await fn();
  const heap0 = process.memoryUsage().heapUsed;
  const samples = new Float64Array(calls);
  for (let i = 0; i < calls; i++) {
    const t0 = performance.now();
    await fn();
    samples[i] = performance.now() - t0;
  }
  const sorted = Float64Array.from(samples).sort();
  return {
    name,
    calls,
    meanMs: samples.reduce((a, b) => a + b, 0) / calls,
    p50Ms: sorted[Math.floor(calls * 0.5)]!,
    p99Ms: sorted[Math.min(calls - 1, Math.floor(calls * 0.99))]!,
    heapDeltaKb: (process.memoryUsage().heapUsed - heap0) / 1024,
  };
}

const ANSWER = `The next [Fed decision](/e/fed-2026-12-09) is **Wed, Dec 9, 2:00 PM ET**, in about 4 days. Polymarket prices a 25 bps increase at 97% ($106.6M traded, read 1 min ago).

- **20x SOL long:** 8.1% liq odds through it (Brace's model), against 0.07% on a quiet day.
- **Safe leverage:** about 15.2x for longs, 14.3x for shorts.
- Funding is 10.6% APR ([SOL](/markets/SOL)).

| Market | 1σ move | 20x odds |
|---|---|---|
| BTC | 1.1% | 0.32% |
| ETH | 2.0% | 15% |
| SOL | 1.7% | 9.9% |

It is a model, not a forecast. How much leverage to use is your decision.`;

describe.skipIf(process.env.BENCH !== "1")("Brace AI bench", () => {
  it("measures the per-question server work", async () => {
    const big = {
      messages: Array.from({ length: 15 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x".repeat(i === 14 ? 1500 : 1400) })),
      context: { kind: "event", id: "fed-2026-12-09" },
    };
    const parsed = parseChatRequest(big);
    if (!parsed.ok) throw new Error(parsed.message);
    const req = parsed.value;
    const limiter = aiLimiter({ perMinute: 6, perDay: 60, dailyCap: 1e9, maxKeys: 20_000 });
    let k = 0;
    const cfg = { model: "claude-sonnet-5-5", effort: "low" as const, maxTokens: 2048, maxToolRounds: 5 };

    const sizes: Record<string, number> = {};
    const tool = async (label: string, name: string, input: object) => {
      const r = await runTool(name, input, data, new Registry(), NOW);
      expect(r.isError).toBe(false);
      JSON.parse(r.content); // trimmed results are still valid JSON
      sizes[label] = r.content.length;
      return r;
    };

    const results = [
      measure("parseChatRequest (15 turns, 21k chars)", () => parseChatRequest(big), { calls: 2_000 }),
      measure("rate limiter check (20k distinct clients)", () => limiter(`c${k++ % 20_000}`), { calls: 50_000 }),
      measure("toMessages + buildParams (15 turns)", () => buildParams(cfg, toMessages(req, NOW, false)), { calls: 2_000 }),
      measure("parseMarkdown (typical 900-char answer with a table)", () => parseMarkdown(ANSWER), { calls: 5_000 }),
      measure("hypotheticalOdds (one market, one leverage)", () => hypotheticalOdds(SPEC, "long", 20, null), { calls: 5_000 }),
      await measureAsync("tool list_events (60 days, 40 rows of 300)", () => tool("list_events, 40 rows", "list_events", { days_ahead: 60, limit: 40 })),
      await measureAsync("tool list_events (default: 7 days, 15 rows)", () => tool("list_events, default 15 rows", "list_events", {})),
      await measureAsync("tool list_markets (115 markets, top 25 by OI)", () => tool("list_markets, 25 rows", "list_markets", { limit: 25 })),
      await measureAsync("tool get_market (one of 115)", () => tool("get_market", "get_market", { symbol: "M7" })),
    ];
    console.log(report(results));
    const prefix = JSON.stringify(TOOLS).length + SYSTEM_PROMPT.length;
    console.log(`\nCached prefix (system prompt + 7 tools): ${prefix} chars, ~${Math.round(prefix / 4)} tokens`);
    console.log("Tool result sizes (what one call adds to the model's input):");
    for (const [n, c] of Object.entries(sizes)) console.log(`- ${n}: ${c} chars, ~${Math.round(c / 4)} tokens`);
    for (const r of results) expect(r.p99Ms).toBeLessThan(20);
    expect(Math.max(...Object.values(sizes))).toBeLessThanOrEqual(14_100);
  }, 120_000);
});
