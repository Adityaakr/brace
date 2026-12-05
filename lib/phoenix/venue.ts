/**
 * Venue-wide risk: every active Phoenix trader (from the on-chain Global
 * Trader Index), every open position, quoted through each near-term release.
 * Per event: total OI, OI and positions above the at-risk threshold, expected
 * liquidated notional, the distribution by odds band, per-symbol risk and the
 * riskiest positions (wallets shortened).
 *
 * A scan reads ~170 wallets, which takes ~2 minutes under Phoenix's rate
 * limit, so it never runs inside a request: `getVenueRisk` serves the last
 * stored scan and says when a refresh is due; the API route runs the refresh
 * after responding. The result lives in the shared store, so all instances
 * serve the same numbers, and a store lock keeps scans from overlapping.
 */
import { classifySymbol } from "@/config/models";
import { eventMoves, MACRO_EVENTS, nearTermEvents } from "@/lib/events";
import { computeLiqOdds } from "@/lib/odds";
import { productionDeps } from "@/lib/receipts/deps";
import { newIoStats, type IoStats } from "@/lib/receipts/io";
import type { BoardAggregate, QuotedLine } from "@/lib/receipts/model";
import { buildBoard } from "@/lib/receipts/snapshot";
import { getStore, type Store } from "@/lib/receipts/store";
import type { Account, Address, EventDef, EventKind } from "@/lib/types";

export const VENUE_KEY = "venue/risk.json";
export const VENUE_LOCK_KEY = "venue/scan-lock.json";
/** Serve scans younger than this without refreshing. */
export const VENUE_FRESH_MS = 15 * 60_000;
/** A lock older than this belongs to a scan that died. */
const LOCK_STALE_MS = 6 * 60_000;
/** Events quoted per scan: the near-term slate, at most this many. */
const MAX_EVENTS = 6;

export interface VenueEventRisk {
  event: { id: string; kind: EventKind; title: string; releaseAt: number; symbol?: string };
  board: BoardAggregate;
}

/** One of the largest books in the trader index: a live wallet anyone can open read-only. */
export interface VenueBook {
  authority: Address;
  /** Open notional across all positions, USD. */
  notionalUsd: number;
  positions: number;
}

/** How many of the largest books a scan keeps (the portfolio shows three). */
export const LARGEST_BOOKS = 5;

export interface VenueRisk {
  v: 1;
  scannedAt: number;
  coverage: { authorities: number; fetched: number; failed: number; withPositions: number; positions: number; oiUsd: number; slot: number | null };
  /** The largest books by open notional (absent on scans stored before Dec 5, 2026). */
  largest?: VenueBook[];
  events: VenueEventRisk[];
  perf: { ms: number; calls: number; retries: number };
  errors: string[];
}

export interface ScannedAccount {
  authority: Address;
  account: Account;
}

type Quote = (p: Account["positions"][number], event: EventDef) => ReturnType<typeof computeLiqOdds> | null;

const defaultQuote: Quote = (p, event) => {
  const cls = classifySymbol(p.symbol);
  return eventMoves(event, p, cls) ? computeLiqOdds(p, event, { assetClass: cls }) : null;
};

/** Pure: quote every position through every event and aggregate per event. */
export function venueRiskFrom(accounts: ScannedAccount[], events: EventDef[], quote: Quote = defaultQuote): VenueEventRisk[] {
  return events.map((event) => {
    const lines: QuotedLine[] = [];
    for (const { authority, account } of accounts) {
      for (const p of account.positions) {
        if (!(p.notional > 0)) continue;
        const o = quote(p, event);
        if (!o) continue;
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
    }
    return {
      event: { id: event.id, kind: event.kind, title: event.title, releaseAt: event.releaseAt, ...(event.symbol ? { symbol: event.symbol } : {}) },
      board: buildBoard(lines),
    };
  });
}

export interface ScanDeps {
  discover: (stats: IoStats) => Promise<{ authorities: Address[]; slot: number | null }>;
  fetchAccount: (authority: Address, stats: IoStats) => Promise<Account>;
  events: (now: number) => EventDef[];
  concurrency: number;
}

function defaultScanDeps(): ScanDeps {
  const d = productionDeps();
  return {
    discover: d.discover,
    fetchAccount: d.fetchAccount,
    events: (now) => nearTermEvents(MACRO_EVENTS, now).slice(0, MAX_EVENTS),
    concurrency: 6,
  };
}

/** Discover, fetch and quote the whole venue. ~2 minutes in production. */
export async function scanVenue(now = Date.now(), deps: ScanDeps = defaultScanDeps()): Promise<VenueRisk> {
  const t0 = performance.now();
  const stats = newIoStats();
  const errors: string[] = [];
  const { authorities, slot } = await deps.discover(stats);
  const accounts: ScannedAccount[] = [];
  let failed = 0;
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, deps.concurrency) }, async () => {
      while (next < authorities.length) {
        const authority = authorities[next++]!;
        try {
          accounts.push({ authority, account: await deps.fetchAccount(authority, stats) });
        } catch (err) {
          failed++;
          if (errors.length < 20) errors.push(`${authority.slice(0, 4)}…: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }),
  );
  const positions = accounts.flatMap((a) => a.account.positions).filter((p) => p.notional > 0);
  return {
    v: 1,
    scannedAt: now,
    coverage: {
      authorities: authorities.length,
      fetched: accounts.length,
      failed,
      withPositions: accounts.filter((a) => a.account.positions.length > 0).length,
      positions: positions.length,
      oiUsd: Math.round(positions.reduce((s, p) => s + p.notional, 0) * 100) / 100,
      slot,
    },
    largest: largestBooks(accounts),
    events: venueRiskFrom(accounts, deps.events(now)),
    perf: { ms: Math.round(performance.now() - t0), calls: stats.calls, retries: stats.retries },
    errors,
  };
}

/** Pure: the `n` wallets with the most open notional. */
export function largestBooks(accounts: ScannedAccount[], n = LARGEST_BOOKS): VenueBook[] {
  return accounts
    .map(({ authority, account }) => {
      const open = account.positions.filter((p) => p.notional > 0);
      return { authority, notionalUsd: Math.round(open.reduce((s, p) => s + p.notional, 0)), positions: open.length };
    })
    .filter((b) => b.positions > 0)
    .sort((a, b) => b.notionalUsd - a.notionalUsd)
    .slice(0, n);
}

let inflight: Promise<VenueRisk | null> | null = null;

/**
 * Refresh and store, unless another scan holds a live lock. Returns the new
 * scan, or null if another scan owns it. The store has no compare-and-set, so
 * the lock is write-then-verify: each contender writes its own token and only
 * the one whose token survives proceeds. Same-instance callers share one run.
 */
export function refreshVenueRisk(store: Store = getStore(), now = Date.now(), deps?: ScanDeps): Promise<VenueRisk | null> {
  return (inflight ??= (async () => {
    const lock = await store.getJSON<{ startedAt: number; token?: string }>(VENUE_LOCK_KEY).catch(() => null);
    if (lock && now - lock.startedAt < LOCK_STALE_MS) return null;
    const token = `${now}-${Math.random().toString(36).slice(2)}`;
    await store.putJSON(VENUE_LOCK_KEY, { startedAt: now, token });
    const held = await store.getJSON<{ token?: string }>(VENUE_LOCK_KEY).catch(() => null);
    if (held?.token !== token) return null;
    try {
      const risk = await scanVenue(now, deps);
      await store.putJSON(VENUE_KEY, risk);
      return risk;
    } finally {
      await store.putJSON(VENUE_LOCK_KEY, { startedAt: 0 }).catch(() => {});
    }
  })().finally(() => {
    inflight = null;
  }));
}

export interface VenueRiskRead {
  risk: VenueRisk | null;
  ageMs: number | null;
  /** True when the caller should run `refreshVenueRisk` (after responding). */
  refreshDue: boolean;
}

let refreshingUntil = 0;

/** The last stored scan, and whether a refresh is due. Never runs a scan itself. */
export async function getVenueRisk(store: Store = getStore(), now = Date.now()): Promise<VenueRiskRead> {
  const risk = await store.getJSON<VenueRisk>(VENUE_KEY).catch(() => null);
  const ageMs = risk ? now - risk.scannedAt : null;
  const stale = ageMs === null || ageMs > VENUE_FRESH_MS;
  // One refresh per instance per lock period; the store lock covers other instances.
  const refreshDue = stale && now >= refreshingUntil;
  if (refreshDue) refreshingUntil = now + LOCK_STALE_MS;
  return { risk, ageMs, refreshDue };
}
