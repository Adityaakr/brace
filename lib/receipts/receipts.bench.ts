import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { classifySymbol } from "@/config/models";
import { eventMoves, MACRO_EVENTS } from "@/lib/events";
import { computeLiqOdds } from "@/lib/odds";
import { measure, report } from "@/lib/perf/bench";

import { scoreForecasts } from "./calibration";
import { decodeGtiTraderKeys } from "./discovery";
import { type KalshiEventRaw, summariseLadder } from "./kalshi";
import type { EventSnapshot, QuotedLine } from "./model";
import { normaliseTraderState, type RawTraderState } from "./phoenix-lite";
import { type CandleBar, summarisePath } from "./realized";
import { buildReceipt } from "./receipt";
import { buildBoard } from "./snapshot";

const fx = (n: string) => readFileSync(fileURLToPath(new URL(`./__fixtures__/${n}`, import.meta.url)), "utf8");

it("receipts loop benchmarks", () => {
  const gti = new Uint8Array(Buffer.from(fx("gti.b64"), "base64"));
  const statesText = fx("trader-states.json");
  const marks = new Map(
    (JSON.parse(fx("marks.json")) as { markets: Array<{ symbol: string; mark_price: number }> }).markets.map((m) => [m.symbol, m.mark_price]),
  );
  const event = MACRO_EVENTS.find((e) => e.id === "jobs-2026-12-04")!;
  const sol = (JSON.parse(fx("candles-SOL-20261110.json")) as { bars: CandleBar[] }).bars;
  const ladder = (JSON.parse(fx("kalshi-KXSOLD.json")) as { events: KalshiEventRaw[] }).events[0]!.markets!;
  const RELEASE = Date.UTC(2026, 10, 10, 13, 30);

  const quoteAll = () => {
    const states = JSON.parse(statesText) as Record<string, RawTraderState>;
    const lines: QuotedLine[] = [];
    for (const raw of Object.values(states)) {
      const a = normaliseTraderState(raw, marks, 0);
      for (const p of a.positions) {
        if (!eventMoves(event, p, classifySymbol(p.symbol))) continue;
        const o = computeLiqOdds(p, event);
        lines.push({ ...p, authority: a.authority, positionId: p.id, distance: o.distance, liquidationPrice: o.liquidationPrice, withEvent: o.withEvent, quiet: o.quiet, crossMarginLabel: o.crossMarginLabel });
      }
    }
    return lines;
  };
  const lines = quoteAll();
  // Scale the recorded book to the live exchange's size (~720 positions).
  const big = Array.from({ length: Math.ceil(720 / lines.length) }, (_, i) => lines.map((l) => ({ ...l, authority: `${l.authority}${i}` }))).flat().slice(0, 720);
  const path = summarisePath("SOL", sol, RELEASE - 30 * 60_000, RELEASE + 60 * 60_000)!;
  const snap = { lines: big.map((l) => ({ ...l, symbol: "SOL" })), takenAt: 0, eventId: "x", event, window: { start: 0, end: 1 }, leadMinutes: 60, board: buildBoard(big), market: [] } as unknown as EventSnapshot;
  const forecasts = Array.from({ length: 10_000 }, (_, i) => ({ p: (i % 100) / 100, hit: i % 7 === 0, weight: i }));

  const results = [
    measure(`decodeGtiTraderKeys (167 traders, ${(gti.length / 1024).toFixed(0)} KB)`, () => decodeGtiTraderKeys([gti]), { calls: 500 }),
    measure(`parse + normalise + quote ${Object.keys(JSON.parse(statesText)).length} wallets (${lines.length} positions, ${(statesText.length / 1024).toFixed(0)} KB)`, quoteAll, { calls: 50 }),
    measure("buildBoard (720 positions)", () => buildBoard(big), { calls: 500 }),
    measure("summarisePath (90 one-minute bars)", () => summarisePath("SOL", sol, RELEASE - 30 * 60_000, RELEASE + 60 * 60_000), { calls: 2000 }),
    measure("buildReceipt (720 positions)", () => buildReceipt(snap, { SOL: path }, 1), { calls: 200 }),
    measure("scoreForecasts (10,000 forecasts)", () => scoreForecasts(forecasts), { calls: 100 }),
    measure(`summariseLadder (KXSOLD, ${ladder.length} strikes)`, () => summariseLadder(ladder), { calls: 500 }),
  ];
  console.log("\n" + report(results));
  expect(results[1]!.p50Ms).toBeLessThan(250);
});
