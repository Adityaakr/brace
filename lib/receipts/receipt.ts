/**
 * Post-event receipt: quoted liq odds vs the realized mark-price path, and the
 * running calibration tally across every settled event.
 */
import type { Address } from "@/lib/types";

import { type Forecast, scoreForecasts, weightedTally } from "./calibration";
import { mapLimit, newIoStats, type IoStats } from "./io";
import type { CalibrationTally, EventReceipt, EventSnapshot, ReceiptLineX, ReceiptSummary } from "./model";
import { SNAPSHOT_VERSION } from "./model";
import { type CandleBar, firstTouch, type RealizedPath, summarisePath } from "./realized";
import { KEYS, type Store } from "./store";

/** Paths below this minute coverage are flagged and left out of scoring. */
export const MIN_COVERAGE = 0.9;
/** Quotes at or above this are "informative" (not near-certain no's). */
export const INFORMATIVE_P = 0.01;

/** Build the receipt from a snapshot and realized paths. Pure. */
export function buildReceipt(
  snap: EventSnapshot,
  paths: Record<string, RealizedPath>,
  settledAt: number,
  extra: { errors?: string[]; io?: IoStats; runtimeMs?: number } = {},
): EventReceipt {
  const lines: ReceiptLineX[] = [];
  for (const q of snap.lines) {
    const path = paths[q.symbol];
    if (!path) continue;
    const touchMin = firstTouch(path, q.side, q.liquidationPrice);
    const worstPrice = q.side === "long" ? path.low : path.high;
    const ref = q.markPrice > 0 ? q.markPrice : path.startMark;
    const adverse = q.side === "long" ? (ref - path.low) / ref : (path.high - ref) / ref;
    lines.push({
      positionId: q.positionId,
      authority: q.authority,
      symbol: q.symbol,
      side: q.side,
      notional: q.notional,
      leverage: q.leverage,
      marginMode: q.marginMode,
      quotedWithEvent: q.withEvent,
      quotedQuiet: q.quiet,
      distance: q.distance,
      liquidationPrice: q.liquidationPrice,
      priceAtQuote: q.markPrice,
      worstPrice,
      maxAdverseMove: Math.max(0, adverse),
      touched: touchMin !== null,
      firstTouchMinute: touchMin,
      pathComplete: path.coverage >= MIN_COVERAGE,
    });
  }
  const realizedMoves: Record<string, number> = {};
  for (const [s, p] of Object.entries(paths)) realizedMoves[s] = p.startMark > 0 ? (p.close - p.startMark) / p.startMark : 0;
  return {
    v: SNAPSHOT_VERSION,
    id: `${snap.eventId}:all`,
    eventId: snap.eventId,
    authority: null,
    quotedAt: snap.takenAt,
    settledAt,
    event: snap.event,
    window: snap.window,
    leadMinutes: snap.leadMinutes,
    lines,
    realizedMoves,
    paths,
    summary: summarise(lines),
    board: snap.board,
    market: snap.market,
    errors: extra.errors ?? [],
    perf: { runtimeMs: extra.runtimeMs ?? 0, io: extra.io ?? newIoStats() },
  };
}

export function summarise(lines: readonly ReceiptLineX[]): ReceiptSummary {
  const scored = lines.filter((l) => l.pathComplete);
  const f: Forecast[] = scored.map((l) => ({ p: l.quotedWithEvent, hit: l.touched, weight: l.notional }));
  const usd = weightedTally(f);
  return {
    positions: lines.length,
    traders: new Set(lines.map((l) => l.authority)).size,
    touched: lines.filter((l) => l.touched).length,
    expectedTouches: scored.reduce((s, l) => s + l.quotedWithEvent, 0),
    expectedTouchesQuiet: scored.reduce((s, l) => s + l.quotedQuiet, 0),
    oiUsd: usd.total,
    touchedOiUsd: usd.realized,
    expectedLiqUsd: usd.expected,
    stats: scoreForecasts(f),
    informative: scoreForecasts(f.filter((x) => x.p >= INFORMATIVE_P)),
  };
}

/** One wallet's slice of a public receipt, for /r/[event]?w=<address>. */
export function receiptForWallet(r: EventReceipt, authority: Address): EventReceipt {
  const lines = r.lines.filter((l) => l.authority === authority);
  const symbols = new Set(lines.map((l) => l.symbol));
  return {
    ...r,
    id: `${r.eventId}:${authority}`,
    authority,
    lines,
    paths: Object.fromEntries(Object.entries(r.paths).filter(([s]) => symbols.has(s))),
    summary: summarise(lines),
  };
}

export interface SettleDeps {
  store: Store;
  now: () => number;
  fetchCandles: (symbol: string, fromMs: number, toMs: number, stats: IoStats) => Promise<CandleBar[]>;
  concurrency?: number;
}

/** Fetch realized paths for every quoted symbol and write the receipt. */
export async function settleReceipt(snap: EventSnapshot, deps: SettleDeps): Promise<EventReceipt> {
  const t0 = performance.now();
  const io = newIoStats();
  const symbols = [...new Set(snap.lines.map((l) => l.symbol))].sort();
  const errors: string[] = [];
  const res = await mapLimit(symbols, deps.concurrency ?? 4, (s) => deps.fetchCandles(s, snap.window.start, snap.window.end, io));
  const paths: Record<string, RealizedPath> = {};
  res.forEach((r, i) => {
    const s = symbols[i] as string;
    if (!r.ok) {
      errors.push(`candles ${s}: ${r.error instanceof Error ? r.error.message : String(r.error)}`);
      return;
    }
    const p = summarisePath(s, r.value, snap.window.start, snap.window.end);
    if (p) paths[s] = p;
    else errors.push(`candles ${s}: no bars in window`);
  });
  const receipt = buildReceipt(snap, paths, deps.now(), { errors, io, runtimeMs: 0 });
  receipt.perf.runtimeMs = Math.round(performance.now() - t0);
  await deps.store.putJSON(KEYS.receipt(snap.eventId), receipt);
  return receipt;
}

/**
 * Recompute the calibration tally from every stored receipt. Deterministic
 * and idempotent: running it twice, or concurrently, writes the same tally.
 */
export async function recomputeCalibration(store: Store, now: number): Promise<CalibrationTally> {
  const keys = (await store.list("events/")).filter((k) => k.endsWith("/receipt.json"));
  const receipts = (await Promise.all(keys.map((k) => store.getJSON<EventReceipt>(k)))).filter(
    (r): r is EventReceipt => r !== null,
  );
  receipts.sort((a, b) => a.event.releaseAt - b.event.releaseAt);
  const all: Forecast[] = [];
  for (const r of receipts) {
    for (const l of r.lines) if (l.pathComplete) all.push({ p: l.quotedWithEvent, hit: l.touched, weight: l.notional });
  }
  const tally: CalibrationTally = {
    v: SNAPSHOT_VERSION,
    updatedAt: now,
    events: receipts.map((r) => ({
      eventId: r.eventId,
      title: r.event.title,
      releaseAt: r.event.releaseAt,
      positions: r.summary.positions,
      touched: r.summary.touched,
      expectedTouches: r.summary.expectedTouches,
      brier: r.summary.stats.brier,
    })),
    overall: scoreForecasts(all),
    informative: scoreForecasts(all.filter((f) => f.p >= INFORMATIVE_P)),
    usd: weightedTally(all),
  };
  await store.putJSON(KEYS.calibration(), tally);
  return tally;
}
