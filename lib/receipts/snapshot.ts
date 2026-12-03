/**
 * Pre-event snapshot: quote liq odds for every open Phoenix position before
 * the release and aggregate them into the public board.
 *
 * I/O budget (measured in docs/PERF.md): 1 Phoenix keys call + 1-3 Solana RPC
 * calls to discover owners, one trader-state call per owner at bounded
 * concurrency, up to five Kalshi calls, and exactly one storage write.
 */
import type { Account, Address, EventDef, LiqOdds, ModelInputs, Position } from "@/lib/types";

import type { DiscoveryResult } from "./discovery";
import { mapLimit, newIoStats, type IoStats } from "./io";
import type { MarketOdds } from "./kalshi";
import {
  AT_RISK,
  type BoardAggregate,
  type Coverage,
  type EventSnapshot,
  type QuotedLine,
  SNAPSHOT_VERSION,
  type SymbolRisk,
} from "./model";
import { KEYS, type Store } from "./store";

export interface SnapshotDeps {
  store: Store;
  now: () => number;
  /** Owners to quote. Defaults to on-chain discovery of all active traders. */
  discover: (stats: IoStats) => Promise<DiscoveryResult>;
  fetchAccount: (authority: Address, stats: IoStats) => Promise<Account>;
  /** Quote one position through one event; null when it cannot be priced. */
  quote: (position: Position, account: Account, event: EventDef) => LiqOdds | null;
  marketOdds?: (event: EventDef, stats: IoStats) => Promise<{ odds: MarketOdds[]; errors: string[] }>;
  concurrency?: number;
}

export const BANDS = [0, 0.01, 0.05, 0.1, 0.25, 0.5, 1] as const;

/** Window the odds refer to, from the model inputs (default T-30 to T+60). */
export function windowFor(event: EventDef, inputs?: Pick<ModelInputs, "windowMinutes" | "releaseOffsetMinutes">) {
  const offset = inputs?.releaseOffsetMinutes ?? 30;
  const len = inputs?.windowMinutes ?? 90;
  const start = event.releaseAt - offset * 60_000;
  return { start, end: start + len * 60_000 };
}

export function shortWallet(a: string): string {
  return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

/** Aggregate quoted lines into the public board. Pure. */
export function buildBoard(lines: readonly QuotedLine[], threshold = AT_RISK, topN = 10): BoardAggregate {
  const traders = new Set<string>();
  const atRiskTraders = new Set<string>();
  const sym = new Map<string, SymbolRisk>();
  const bands = BANDS.slice(0, -1).map((lo, i) => ({ lo, hi: BANDS[i + 1] as number, oiUsd: 0, positions: 0 }));
  let oiUsd = 0;
  let atRiskUsd = 0;
  let atRiskPositions = 0;
  let expectedLiqUsd = 0;
  let expectedLiqUsdQuiet = 0;
  let expectedLiquidations = 0;
  let expectedLiquidationsQuiet = 0;
  for (const l of lines) {
    traders.add(l.authority);
    oiUsd += l.notional;
    expectedLiqUsd += l.withEvent * l.notional;
    expectedLiqUsdQuiet += l.quiet * l.notional;
    expectedLiquidations += l.withEvent;
    expectedLiquidationsQuiet += l.quiet;
    const risky = l.withEvent >= threshold;
    if (risky) {
      atRiskUsd += l.notional;
      atRiskPositions++;
      atRiskTraders.add(l.authority);
    }
    const band = bands.find((b, i) => l.withEvent >= b.lo && (l.withEvent < b.hi || i === bands.length - 1));
    if (band) {
      band.oiUsd += l.notional;
      band.positions++;
    }
    let s = sym.get(l.symbol);
    if (!s) {
      s = { symbol: l.symbol, positions: 0, oiUsd: 0, longUsd: 0, shortUsd: 0, atRiskUsd: 0, expectedLiqUsd: 0, expectedLiqUsdQuiet: 0 };
      sym.set(l.symbol, s);
    }
    s.positions++;
    s.oiUsd += l.notional;
    if (l.side === "long") s.longUsd += l.notional;
    else s.shortUsd += l.notional;
    if (risky) s.atRiskUsd += l.notional;
    s.expectedLiqUsd += l.withEvent * l.notional;
    s.expectedLiqUsdQuiet += l.quiet * l.notional;
  }
  const top = [...lines]
    .sort((a, b) => b.withEvent * b.notional - a.withEvent * a.notional || b.withEvent - a.withEvent)
    .slice(0, topN)
    .map((l) => ({
      wallet: shortWallet(l.authority),
      symbol: l.symbol,
      side: l.side,
      leverage: round(l.leverage, 2),
      notional: round(l.notional, 2),
      distance: l.distance,
      withEvent: l.withEvent,
      quiet: l.quiet,
      marginMode: l.marginMode,
    }));
  return {
    traders: traders.size,
    positions: lines.length,
    oiUsd,
    atRiskUsd,
    atRiskPositions,
    atRiskTraders: atRiskTraders.size,
    threshold,
    expectedLiqUsd,
    expectedLiqUsdQuiet,
    expectedLiquidations,
    expectedLiquidationsQuiet,
    bands,
    bySymbol: [...sym.values()].sort((a, b) => b.expectedLiqUsd - a.expectedLiqUsd || b.oiUsd - a.oiUsd),
    top,
  };
}

/**
 * Quote every position held by `authorities` through `event`. Does not store
 * anything; `takeSnapshot` does. Exposed for the live board preview.
 */
export async function quoteBook(
  event: EventDef,
  deps: SnapshotDeps,
  stats: IoStats = newIoStats(),
): Promise<Omit<EventSnapshot, "perf" | "takenAt" | "leadMinutes"> & { quoteMs: number }> {
  const errors: string[] = [];
  let discovery: DiscoveryResult;
  let source: Coverage["source"] = "phoenix-gti";
  try {
    discovery = await deps.discover(stats);
  } catch (err) {
    // Chain discovery down: fall back to the owners in the latest snapshot
    // we hold, so the board degrades to "last known book" instead of empty.
    errors.push(`discovery: ${msg(err)}`);
    discovery = await previousAuthorities(deps.store);
    source = "previous-snapshot";
  }
  const results = await mapLimit(discovery.authorities, deps.concurrency ?? 8, (a) => deps.fetchAccount(a, stats));
  const lines: QuotedLine[] = [];
  const inputs: Record<string, ModelInputs> = {};
  let failed = 0;
  let withPositions = 0;
  let quoteMs = 0;
  results.forEach((r, i) => {
    const authority = discovery.authorities[i] as Address;
    if (!r.ok) {
      failed++;
      if (errors.length < 20) errors.push(`account ${shortWallet(authority)}: ${msg(r.error)}`);
      return;
    }
    const account = r.value;
    if (account.positions.length > 0) withPositions++;
    for (const p of account.positions) {
      if (!(p.notional > 0)) continue;
      const t0 = performance.now();
      let o: LiqOdds | null = null;
      try {
        o = deps.quote(p, account, event);
      } catch (err) {
        if (errors.length < 20) errors.push(`quote ${p.id}: ${msg(err)}`);
      }
      quoteMs += performance.now() - t0;
      if (!o) continue;
      inputs[p.symbol] ??= o.inputs;
      lines.push({
        authority,
        positionId: p.id,
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        notional: p.notional,
        leverage: p.leverage,
        marginMode: p.marginMode,
        markPrice: p.markPrice,
        distance: o.distance,
        liquidationPrice: o.liquidationPrice,
        withEvent: o.withEvent,
        quiet: o.quiet,
        crossMarginLabel: o.crossMarginLabel,
      });
    }
  });
  let market: MarketOdds[] = [];
  if (deps.marketOdds) {
    try {
      const m = await deps.marketOdds(event, stats);
      market = m.odds;
      errors.push(...m.errors.map((e) => `kalshi ${e}`));
    } catch (err) {
      errors.push(`kalshi: ${msg(err)}`);
    }
  }
  const firstInputs = Object.values(inputs)[0];
  return {
    v: SNAPSHOT_VERSION,
    eventId: event.id,
    event,
    window: windowFor(event, firstInputs),
    inputs,
    lines,
    board: buildBoard(lines),
    market,
    coverage: {
      traderAccounts: discovery.traderAccounts,
      authorities: discovery.authorities.length,
      fetched: discovery.authorities.length - failed,
      failed,
      withPositions,
      slot: discovery.slot,
      source,
    },
    errors,
    quoteMs,
  };
}

/** Quote the book and persist it as the event's snapshot (one write). */
export async function takeSnapshot(event: EventDef, deps: SnapshotDeps): Promise<EventSnapshot> {
  const t0 = performance.now();
  const takenAt = deps.now();
  const io = newIoStats();
  const { quoteMs, ...q } = await quoteBook(event, deps, io);
  const snap: EventSnapshot = {
    ...q,
    takenAt,
    leadMinutes: Math.round((event.releaseAt - takenAt) / 60_000),
    perf: { runtimeMs: Math.round(performance.now() - t0), io, quoteMs: Math.round(quoteMs * 100) / 100 },
  };
  await deps.store.putJSON(KEYS.snapshot(event.id), snap);
  return snap;
}

async function previousAuthorities(store: Store): Promise<DiscoveryResult> {
  const keys = (await store.list("events/")).filter((k) => k.endsWith("/snapshot.json"));
  let best: EventSnapshot | null = null;
  for (const k of keys) {
    const s = await store.getJSON<EventSnapshot>(k);
    if (s && (!best || s.takenAt > best.takenAt)) best = s;
  }
  const authorities = best ? [...new Set(best.lines.map((l) => l.authority))].sort() : [];
  return { traderAccounts: authorities.length, authorities, slot: null };
}

function msg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function round(x: number, d: number) {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}
