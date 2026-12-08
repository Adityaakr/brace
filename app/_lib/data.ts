/**
 * The UI's only door to data. Pages call these functions; nothing else in
 * app/ imports provider code.
 *
 *  - Wallets: lib/phoenix getAccount (15 s per-wallet cache, markets cached
 *    10 min) → lib/odds for every position × event.
 *  - Events: lib/events (macro slate + earnings for held equity perps).
 *  - Board, receipts, calibration: lib/receipts store, read through a short
 *    memo so a burst of page views costs one storage read. Until the first
 *    snapshot exists, pages show an honest empty or pending state.
 */
import type { Commitment } from "@/lib/receipts/commit";
import { after } from "next/server";
import { noteWalletView } from "@/lib/stats/usage";
import { classifySymbol } from "@/config/models";
import { earningsEvents, MACRO_EVENTS, nearTermEvents } from "@/lib/events";
import { getAccount, getMarkets, isAddress } from "@/lib/phoenix";
import { HttpError } from "@/lib/receipts/io";
import type { BoardAggregate, CalibrationTally, EventReceipt, EventSnapshot } from "@/lib/receipts/model";
import { refreshVenueRisk, VENUE_FRESH_MS, VENUE_KEY, type VenueRisk } from "@/lib/phoenix/venue";
import { RECEIPT_EXTRAS } from "@/lib/receipts/events";
import { getStore, KEYS } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import { buildWalletView } from "./adapt";
import { toSlateEvent } from "./events";
import { emptyCalibration, emptyReceipt } from "./empty";
import type { BoardStats, Calibration, EventExposure, Receipt, SlateEvent, Wallet } from "./model";
import { boardFromAggregate, calibrationFromTally, receiptFromReceipt, receiptFromSnapshot } from "./receipts";

export type Result<T> = { ok: true; data: T } | { ok: false; error: WalletError };

export type WalletError =
  | { kind: "invalid-address"; message: string }
  | { kind: "not-found"; message: string }
  | { kind: "upstream"; message: string; retryable: boolean };

export interface WalletView {
  wallet: Wallet;
  exposures: EventExposure[];
  /** Set when the pasted address was a trader account and we resolved its owner. */
  resolvedFrom?: string;
}

/** A released event stays on a wallet's slate this long, so its receipt is one tap away. */
const RECENT_MS = 36 * 3600_000;

const macroSlate: SlateEvent[] = MACRO_EVENTS.map((d) => toSlateEvent(d));

export async function getSlate(): Promise<SlateEvent[]> {
  return macroSlate;
}

/** Near-term macro events still to come (or in their window), soonest first. */
export async function getUpcoming(now: number): Promise<SlateEvent[]> {
  return nearTermEvents(MACRO_EVENTS, now).map((d) => toSlateEvent(d));
}

/** Macro events plus earnings rows from Phoenix market metadata. */
async function allDefs(now: number, earningsDays = 14): Promise<EventDef[]> {
  let earnings: EventDef[] = [];
  try {
    const markets = await getMarkets();
    earnings = earningsEvents(markets.values(), now, earningsDays);
  } catch {
    /* markets unavailable: macro slate still renders */
  }
  return [...MACRO_EVENTS, ...earnings].sort((a, b) => a.releaseAt - b.releaseAt);
}

export async function getEvent(slug: string): Promise<SlateEvent | null> {
  const macro = macroSlate.find((e) => e.slug === slug);
  if (macro) return macro;
  // Judging week's extra receipt events (trade balance, PPI): receipt pages only.
  const extra = RECEIPT_EXTRAS.find((d) => d.id === slug);
  if (extra) return toSlateEvent(extra);
  // Earnings slugs carry their date ("earnings-avgo-2026-12-09"): look them up around it.
  const m = /^earnings-[a-z0-9]+-(\d{4}-\d{2}-\d{2})$/.exec(slug);
  if (!m) return null;
  try {
    const markets = await getMarkets();
    const def = earningsEvents(markets.values(), Date.parse(m[1]!)).find((d) => d.id === slug);
    return def ? toSlateEvent(def) : null;
  } catch {
    return null;
  }
}

/** The engine's definition behind a slate slug (macro, or earnings by its dated id). */
export async function getEventDef(slug: string): Promise<EventDef | null> {
  const macro = MACRO_EVENTS.find((d) => d.id === slug) ?? RECEIPT_EXTRAS.find((d) => d.id === slug);
  if (macro) return macro;
  const m = /^earnings-[a-z0-9]+-(\d{4}-\d{2}-\d{2})$/.exec(slug);
  if (!m) return null;
  try {
    const markets = await getMarkets();
    return earningsEvents(markets.values(), Date.parse(m[1]!)).find((d) => d.id === slug) ?? null;
  } catch {
    return null;
  }
}

/**
 * Events worth quoting for this book: upcoming or in-window, plus releases
 * from the last 36 h (their receipt is one tap away), out to two weeks ahead. Earnings only for
 * stocks the wallet holds, filtered before quoting so no CPU is spent on them.
 */
function walletEvents(defs: EventDef[], held: Set<string>, now: number): EventDef[] {
  const relevant = defs.filter((d) => d.kind !== "earnings" || (d.symbol !== undefined && held.has(d.symbol)));
  const ahead = new Set(nearTermEvents(relevant, now));
  return relevant.filter((d) => ahead.has(d) || (d.releaseAt + 60 * 60_000 > now - RECENT_MS && d.releaseAt <= now));
}

/** `track: false` for crawlers and share images: only a person's view counts toward usage (lib/stats/usage). */
export async function getWalletView(address: string, now: number, opts: { track?: boolean } = {}): Promise<Result<WalletView>> {
  if (!isAddress(address)) {
    return { ok: false, error: { kind: "invalid-address", message: "That doesn't look like a Solana address. Paste the wallet that owns the Phoenix account." } };
  }
  try {
    const [account, defs, markets] = await Promise.all([getAccount(address), allDefs(now), getMarkets().catch(() => null)]);
    if (account.empty) {
      return { ok: false, error: { kind: "not-found", message: "This wallet has no Phoenix trader account. If you trade through an embedded wallet, paste its owner address." } };
    }
    const assetClassOf = (s: string) => classifySymbol(s, markets?.get(s)?.assetClass);
    const held = new Set(account.positions.map((p) => p.symbol));
    const view = buildWalletView(account, walletEvents(defs, held, now), { source: "phoenix", assetClassOf });
    // One quote per position per release it is priced through, as /api/v1/wallet counts them.
    if (opts.track !== false) noteWalletView(account.authority, view.exposures.reduce((n, x) => n + x.odds.length, 0), now);
    return { ok: true, data: { ...view, resolvedFrom: account.resolvedFrom } };
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 0;
    if (status === 404) {
      return { ok: false, error: { kind: "not-found", message: "Phoenix has no trader account for this address." } };
    }
    const retryable = status === 0 || status === 408 || status === 429 || status >= 500;
    return {
      ok: false,
      error: {
        kind: "upstream",
        message:
          status === 429
            ? "Phoenix is rate-limiting us. Give it a few seconds and try again."
            : retryable
              ? "Phoenix didn't answer in time. Your positions are fine; we just couldn't read them."
              : `Phoenix rejected the request (HTTP ${status}).`,
        retryable,
      },
    };
  }
}

/* ---------- receipts store (short memo: one storage read per burst) ---------- */

const STORE_TTL_MS = 30_000;
const storeMemo = new Map<string, { at: number; p: Promise<unknown>; value?: unknown; settled?: boolean }>();
/** Past the TTL, a stored value this old is still served at once while one re-read runs behind it. */
const STORE_SWR_MS = 10 * 60_000;

async function readStore<T>(key: string): Promise<T | null> {
  const hit = storeMemo.get(key);
  const t = Date.now();
  // Fresh: the value, or the read in flight. A refresh in flight still answers with the value it replaces.
  if (hit && t - hit.at < STORE_TTL_MS) return hit.settled ? (hit.value as T | null) : (hit.p as Promise<T | null>);
  const load = () => {
    const entry: { at: number; p: Promise<unknown>; value?: unknown; settled?: boolean } = { at: t, p: Promise.resolve(null), value: hit?.value, settled: hit?.settled };
    entry.p = (async () => {
      try {
        const v = await getStore().getJSON<T>(key);
        entry.value = v;
        entry.settled = true;
        return v;
      } catch {
        // Storage not configured or unreachable: a recent value beats the empty state.
        if (hit?.settled) return hit.value as T | null;
        return null;
      }
    })();
    storeMemo.delete(key);
    storeMemo.set(key, entry);
    if (storeMemo.size > 200) storeMemo.delete(storeMemo.keys().next().value!);
    return entry.p as Promise<T | null>;
  };
  // Stale but recent (the blob read takes ~0.5 s): answer with it and re-read once behind it.
  if (hit?.settled && t - hit.at < STORE_TTL_MS + STORE_SWR_MS) {
    void load();
    return hit.value as T | null;
  }
  return load();
}

export async function getReceipt(slug: string): Promise<Result<Receipt> | null> {
  const event = await getEvent(slug);
  if (!event) return null;
  const receipt = await readStore<EventReceipt>(KEYS.receipt(slug));
  if (receipt) return { ok: true, data: receiptFromReceipt(event, receipt) };
  const snap = await readStore<EventSnapshot>(KEYS.snapshot(slug));
  if (snap) return { ok: true, data: receiptFromSnapshot(event, snap) };
  return { ok: true, data: emptyReceipt(event) };
}

/** The Solana commitment of an event's frozen quotes; null when none was made (no commit key, or before this existed). */
export async function getCommitment(slug: string): Promise<Commitment | null> {
  return readStore<Commitment>(KEYS.commitment(slug));
}

/** The pre-release board for one event; null until the receipts loop has snapshotted it. */
export async function getBoard(slug: string): Promise<BoardStats | null> {
  const event = await getEvent(slug);
  if (!event) return null;
  const snap = await readStore<EventSnapshot>(KEYS.snapshot(slug));
  return snap ? boardFromAggregate(snap.board, snap.takenAt) : null;
}

/** A venue scan older than this is not shown as "live": the positions it priced have moved on (as on the landing). */
const LIVE_SCAN_MAX_AGE_MS = 24 * 3600_000;

export interface BoardView {
  stats: BoardStats;
  /** "snapshot": the frozen pre-print quotes the receipt scores; "live": the latest venue-wide scan. */
  source: "snapshot" | "live";
  at: number;
}

/**
 * The board for one release, as /board and its share image show it: the
 * published pre-print snapshot once it exists (what the receipt scores),
 * before that the live venue-wide scan when it covers the release and is
 * under a day old. Null when neither exists.
 */
export async function getBoardView(slug: string, now: number): Promise<BoardView | null> {
  const snap = await getBoard(slug);
  if (snap?.takenAt) return { stats: snap, source: "snapshot", at: Date.parse(snap.takenAt) };
  const scan = await getVenueScan(now);
  if (!scan || now - scan.scannedAt > LIVE_SCAN_MAX_AGE_MS) return null;
  const v = scan.events.find((e) => e.event.id === slug && e.board.positions > 0);
  return v ? { stats: boardFromAggregate(v.board, scan.scannedAt), source: "live", at: scan.scannedAt } : null;
}

/**
 * Real open interest at risk into one event, never a sample: the venue-wide
 * scan (every trader in Phoenix's index, refreshed every 15 min by
 * /api/v1/venue/risk) when it covers the event, else the pre-release
 * snapshot the receipts loop took. Null when neither exists.
 */
export async function getEventBoard(slug: string): Promise<{ board: BoardAggregate; at: number; source: "venue" | "snapshot" } | null> {
  const [venue, snap] = await Promise.all([readStore<VenueRisk>(VENUE_KEY), readStore<EventSnapshot>(KEYS.snapshot(slug))]);
  const v = venue?.events.find((e) => e.event.id === slug);
  if (v) return { board: v.board, at: venue!.scannedAt, source: "venue" };
  if (snap) return { board: snap.board, at: snap.takenAt, source: "snapshot" };
  return null;
}

/**
 * The last venue-wide scan (every Phoenix trader quoted through each
 * near-term release), through the same 30 s memo; null until one exists.
 * When it is older than the scan interval, a refresh runs after the
 * response (at most once per instance per 6 minutes; the store lock in
 * refreshVenueRisk keeps instances from scanning twice), so a page view
 * never waits on the ~2 minute scan.
 */
export async function getVenueScan(now: number): Promise<VenueRisk | null> {
  const scan = await readStore<VenueRisk>(VENUE_KEY);
  if ((!scan || now - scan.scannedAt > VENUE_FRESH_MS) && now >= venueRefreshUntil) {
    venueRefreshUntil = now + 6 * 60_000;
    try {
      after(async () => {
        try {
          // Mark the cached scan stale, not gone: the next read answers with it and re-reads the new one.
          const h = (await refreshVenueRisk()) ? storeMemo.get(VENUE_KEY) : undefined;
          if (h) h.at = Date.now() - STORE_TTL_MS;
        } catch (err) {
          console.error("venue risk refresh failed", err);
        }
      });
    } catch {
      // Outside a request (tests, scripts): nothing to schedule.
    }
  }
  return scan;
}
let venueRefreshUntil = 0;

/**
 * The last stored venue scan, read only: never schedules a refresh. For the
 * trade terminal, whose instance must keep Phoenix's rate limit for the
 * market it serves; the home and event pages keep the scan fresh.
 */
export async function storedVenueScan(): Promise<VenueRisk | null> {
  return readStore<VenueRisk>(VENUE_KEY);
}

/** True once the receipts loop has settled this event. */
export async function hasReceipt(slug: string): Promise<boolean> {
  return (await readStore<EventReceipt>(KEYS.receipt(slug))) !== null;
}

export async function getCalibration(): Promise<{ data: Calibration; live: boolean }> {
  const tally = await readStore<CalibrationTally>(KEYS.calibration());
  if (tally) return { data: calibrationFromTally(tally, macroSlate), live: true };
  return { data: emptyCalibration(macroSlate), live: false };
}

/**
 * The calendar: every macro release and every Phoenix equity perp's earnings
 * from a day ago to 60 days out, soonest first. Earnings come from Phoenix
 * market metadata (cached 10 min, bundled snapshot as fallback).
 */
export async function getCalendar(now: number): Promise<SlateEvent[]> {
  const defs = await allDefs(now, CALENDAR_DAYS);
  const end = now + CALENDAR_DAYS * 86_400_000;
  return defs.filter((d) => d.releaseAt + 60 * 60_000 > now - 24 * 3600_000 && d.releaseAt <= end).map((d) => toSlateEvent(d));
}
const CALENDAR_DAYS = 60;
