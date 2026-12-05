/**
 * lib/receipts records (snapshot, receipt, calibration tally) → UI view model.
 * Pure functions: the store read happens once in data.ts.
 */
import { shortAddress } from "@/lib/phoenix/address";
import type { BoardAggregate, CalibrationTally, EventReceipt, EventSnapshot } from "@/lib/receipts/model";
import { band } from "./format";
import type { Band, BoardStats, Calibration, Receipt, ReceiptLine, SlateEvent } from "./model";

const BAND_ORDER: Band[] = ["calm", "watch", "danger", "critical"];

/** The store buckets notional at 0/1/5/10/25/50/100%; the UI shows four bands (<1, 1–5, 5–25, ≥25). */
export function boardFromAggregate(b: BoardAggregate, takenAt?: number): BoardStats {
  const acc = new Map<Band, { positions: number; notional: number }>(BAND_ORDER.map((x) => [x, { positions: 0, notional: 0 }]));
  for (const row of b.bands) {
    const slot = acc.get(band(row.lo + 1e-9))!;
    slot.positions += row.positions;
    slot.notional += row.oiUsd;
  }
  return {
    wallets: b.traders,
    positions: b.positions,
    notional: b.oiUsd,
    notionalAbove25: b.atRiskUsd,
    bands: BAND_ORDER.map((x) => ({ band: x, ...acc.get(x)! })),
    expectedLiquidations: b.expectedLiquidations,
    expectedLiquidationsQuiet: b.expectedLiquidationsQuiet,
    expectedLiqUsd: b.expectedLiqUsd,
    bySymbol: b.bySymbol.map((s) => ({ symbol: s.symbol, positions: s.positions, oiUsd: s.oiUsd, atRiskUsd: s.atRiskUsd, expectedLiqUsd: s.expectedLiqUsd })),
    top: b.top.map((t) => ({ wallet: t.wallet, symbol: t.symbol, side: t.side, leverage: t.leverage, notional: t.notional, distance: t.distance, withEvent: t.withEvent, quiet: t.quiet })),
    takenAt: takenAt ? new Date(takenAt).toISOString() : undefined,
  };
}

/** Before settlement: the frozen quotes, no realized column yet. */
export function receiptFromSnapshot(event: SlateEvent, snap: EventSnapshot): Receipt {
  const lines: ReceiptLine[] = [...snap.lines]
    .sort((a, b) => b.withEvent - a.withEvent)
    .map((l) => ({
      wallet: shortAddress(l.authority),
      address: l.authority,
      market: l.symbol,
      side: l.side,
      leverage: l.leverage,
      notional: l.notional,
      quoted: l.withEvent,
      quiet: l.quiet,
      liqDistance: l.distance,
      realizedMove: null,
      touched: null,
    }));
  const now = Date.now();
  return {
    event,
    state: now >= snap.window.start ? "live" : "upcoming",
    snapshotAt: new Date(snap.takenAt).toISOString(),
    realized: [],
    lines,
    summary: {
      positions: lines.length,
      traders: snap.board.traders,
      expectedTouches: lines.reduce((a, l) => a + l.quoted, 0),
      expectedTouchesQuiet: lines.reduce((a, l) => a + l.quiet, 0),
      touched: null,
      brier: null,
      oiUsd: snap.board.oiUsd,
    },
  };
}

export function receiptFromReceipt(event: SlateEvent, r: EventReceipt): Receipt {
  const lines: ReceiptLine[] = [...r.lines]
    .sort((a, b) => Number(b.touched) - Number(a.touched) || b.quotedWithEvent - a.quotedWithEvent)
    .map((l) => ({
      wallet: shortAddress(l.authority),
      address: l.authority,
      market: l.symbol,
      side: l.side,
      leverage: l.leverage,
      notional: l.notional,
      quoted: l.quotedWithEvent,
      quiet: l.quotedQuiet,
      liqDistance: l.distance,
      realizedMove: l.side === "long" ? -l.maxAdverseMove : l.maxAdverseMove,
      touched: l.touched,
      firstTouchMinute: l.firstTouchMinute,
    }));
  return {
    event,
    state: r.settledAt ? "settled" : "live",
    snapshotAt: new Date(r.quotedAt).toISOString(),
    settledAt: r.settledAt ? new Date(r.settledAt).toISOString() : undefined,
    realized: Object.values(r.paths).map((p) => ({
      market: p.symbol,
      open: p.startMark,
      low: p.low,
      high: p.high,
      close: p.close,
      bars: p.bars,
      coverage: p.coverage,
    })),
    lines,
    summary: {
      positions: r.summary.positions,
      traders: r.summary.traders,
      expectedTouches: r.summary.expectedTouches,
      expectedTouchesQuiet: r.summary.expectedTouchesQuiet,
      touched: r.summary.touched,
      brier: r.summary.stats.brier,
      oiUsd: r.summary.oiUsd,
      touchedOiUsd: r.summary.touchedOiUsd,
    },
  };
}

export function calibrationFromTally(t: CalibrationTally, slate: SlateEvent[], now = Date.now()): Calibration {
  const settled = new Map(t.events.map((e) => [e.eventId, e]));
  const events: Calibration["events"] = t.events.map((e) => ({
    slug: e.eventId,
    title: e.title,
    at: new Date(e.releaseAt).toISOString(),
    positions: e.positions,
    brier: e.brier,
    state: "settled" as const,
  }));
  for (const e of slate) {
    if (settled.has(e.slug)) continue;
    const end = new Date(e.windowEnd).getTime();
    // A past event with no receipt reads "Not tracked", never "Upcoming".
    if (end <= now) {
      events.push({ slug: e.slug, title: e.title, at: e.at, positions: 0, brier: null, state: "untracked" });
    } else {
      events.push({ slug: e.slug, title: e.title, at: e.at, positions: 0, brier: null, state: new Date(e.at).getTime() - 30 * 60_000 <= now ? "live" : "upcoming" });
    }
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return {
    events,
    buckets: t.overall.buckets.map((b) => ({ lo: b.lo, hi: b.hi, n: b.n, meanQuoted: b.meanP, touchedShare: b.hitRate })),
    totalPositions: t.overall.n,
  };
}
