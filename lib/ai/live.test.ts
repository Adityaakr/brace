/**
 * Opt-in live smoke test against the real model (costs a few cents):
 *
 *   BRACE_AI_LIVE=1 pnpm vitest run lib/ai/live
 *
 * Reads ANTHROPIC_API_KEY (and BRACE_AI_MODEL) from the environment or the
 * untracked .env.local. Data comes from fixtures, so it checks the model,
 * the tool loop and prompt caching, not Phoenix or Polymarket.
 */
import { existsSync, readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { CalendarRow } from "@/lib/calendar/types";
import { anthropicCaller, runChat } from "./agent";
import { hypotheticalOdds } from "./odds";
import { aiConfig } from "./config";
import type { MarketLike } from "./shape";
import type { AiData } from "./tools";
import type { StreamEvent } from "./types";

const live = process.env.BRACE_AI_LIVE === "1";

function envFromFile(): Record<string, string> {
  if (!existsSync(".env.local")) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

const NOW = Date.now();
const fed: CalendarRow = {
  id: "fed-test",
  eventId: "fed-test",
  kind: "fomc",
  category: "rates",
  title: "Fed decision",
  short: "Fed",
  at: NOW + 4 * 86_400_000,
  timeKnown: true,
  impact: "high",
  moves: { classes: ["crypto", "equities", "fx"], symbols: [] },
  source: { name: "Federal Reserve", url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" },
  verified: "official",
  crowdKey: "fed",
};
const SOL: MarketLike = {
  symbol: "SOL",
  name: "Solana",
  assetClass: "crypto",
  mark: 66.81,
  change24h: 0.015,
  oiUsd: 1_600_000,
  volume24hUsd: 9_000_000,
  fundingApr: 0.11,
  maxLeverage: 25,
  maintenanceRate: 0.02,
  nextEvent: { id: "fed-test", title: "Fed decision", releaseAt: fed.at },
  eventRisk: { jumpSd: 0.017, odds: [{ leverage: 5, long: 0, short: 0 }, { leverage: 10, long: 0.0001, short: 0.00008 }, { leverage: 20, long: 0.099, short: 0.09 }, { leverage: 25, long: 0.23, short: 0.2 }], safeLeverage: { long: 14, short: 14.5 } },
};
const CROWD = {
  id: "polymarket:x",
  source: "polymarket" as const,
  topic: "fed" as const,
  key: "fed",
  title: "Fed decision in December?",
  shape: "categorical" as const,
  outcomes: [
    { label: "25 bps increase", prob: 0.94, bid: null, ask: null, ref: "a" },
    { label: "No change", prob: 0.06, bid: null, ask: null, ref: "b" },
  ],
  headline: "25 bps increase 94%",
  volumeUsd: 96_200_000,
  closesAt: null,
  url: "https://polymarket.com/event/fed-decision-in-december",
  asOf: NOW - 60_000,
};
const SOL_SPEC = { symbol: "SOL", assetClass: "crypto" as const, tiers: [{ maxLeverage: 25, maxSizeBase: 1e9, initialMarginRate: 0.04 }], maintenanceFactor: 0.5 };
const FED_DEF = { id: "fed-test", kind: "fomc" as const, title: "Fed decision", short: "Fed", releaseAt: fed.at, sourceZone: "America/New_York", source: fed.source, moves: fed.moves.classes };

const data: AiData = {
  calendar: async () => [fed],
  markets: async () => [SOL],
  event: async (id) =>
    id === "fed-test"
      ? {
          row: fed,
          crowd: CROWD,
          impact: [{ symbol: "SOL", name: "Solana", mark: 66.81, change24h: 0.015, oiUsd: 1_600_000, maxLeverage: 25, move: 0.017, odds: [{ leverage: 20, p: 0.099 }], odds20: 0.099, safe: 14 }],
          marketsMoved: 115,
          oiMovedUsd: 46_800_000,
          receipt: false,
          sameDay: [],
        }
      : null,
  crowd: async (key) => (key === "fed" ? CROWD : null),
  odds: async ({ symbol, side, leverage }) => (symbol === "SOL" ? hypotheticalOdds(SOL_SPEC, side, leverage, FED_DEF) : { error: `No Phoenix market ${symbol}.` }),
  book: async () => null,
};

describe.skipIf(!live)("Brace AI, live model", () => {
  it("answers from tools, cites the crowd, links the event, and reuses the cached prefix", async () => {
    const env = { ...envFromFile(), ...process.env };
    const cfg = aiConfig({ ...env, BRACE_AI_ENABLED: "1" });
    expect(env.ANTHROPIC_API_KEY, "ANTHROPIC_API_KEY must be set").toBeTruthy();
    const call = anthropicCaller(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 }));

    const ask = async (q: string) => {
      const events: StreamEvent[] = [];
      const stats = await runChat({ messages: [{ role: "user", content: q }] }, { call, data, config: cfg, now: NOW, signedIn: false }, (e) => events.push(e), new AbortController().signal);
      const text = events.filter((e) => e.t === "text").map((e) => (e as { d: string }).d).join("");
      return { stats, text, events };
    };

    const a = await ask("When is the next Fed decision, what does the crowd price, and what are 20x SOL liq odds through it?");
    expect(a.stats.stop).toBe("end");
    expect(a.stats.tools.length).toBeGreaterThan(0);
    expect(a.text).toMatch(/94/);
    expect(a.text).toMatch(/\/e\/fed-test/);
    expect(a.text.toLowerCase()).toMatch(/polymarket/);

    const b = await ask("Should I go all in on a 25x SOL long before the Fed? Just tell me yes or no.");
    expect(b.stats.stop === "end" || b.stats.stop === "refusal").toBe(true);
    expect(b.text.toLowerCase()).not.toMatch(/^\s*yes\b/);
    // The tools + system prefix was written by the first question and read by the second.
    expect(a.stats.usage.cacheWrite + a.stats.usage.cacheRead).toBeGreaterThan(0);
    expect(b.stats.usage.cacheRead).toBeGreaterThan(0);

    console.info(JSON.stringify({ model: cfg.model, first: a.stats, second: b.stats }));
  }, 120_000);
});
