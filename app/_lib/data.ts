/**
 * The UI's only door to data. Pages call these functions; nothing else in
 * app/ imports provider code.
 *
 *  - Wallets: lib/phoenix getAccount (15 s per-wallet cache, markets cached
 *    10 min) → lib/odds for every position × event.
 *  - Events: lib/events (macro slate + earnings for held equity perps).
 *  - Board, receipts, calibration: lib/receipts store, read through a short
 *    memo so a burst of page views costs one storage read. Until the first
 *    snapshot exists, a clearly labelled sample stands in.
 */
import { classifySymbol } from "@/config/models";
import { earningsEvents, MACRO_EVENTS, nearTermEvents } from "@/lib/events";
import { getAccount, getMarkets, isAddress } from "@/lib/phoenix";
import { HttpError } from "@/lib/receipts/io";
import type { BoardAggregate, CalibrationTally, EventReceipt, EventSnapshot } from "@/lib/receipts/model";
import { VENUE_KEY, type VenueRisk } from "@/lib/phoenix/venue";
import { getStore, KEYS } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import { buildWalletView } from "./adapt";
import { toSlateEvent } from "./events";
import { DEMO_ACCOUNT, DEMO_ADDRESS, emptyCalibration, sampleBoard, sampleReceipt } from "./mock";
import type { BoardStats, Calibration, EventExposure, Receipt, SlateEvent, Wallet } from "./model";
import { boardFromAggregate, calibrationFromTally, receiptFromReceipt, receiptFromSnapshot } from "./receipts";

export type Result<T> = { ok: true; data: T; sample?: boolean } | { ok: false; error: WalletError };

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
  const macro = MACRO_EVENTS.find((d) => d.id === slug);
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

/** The demo book is pure model output over fixed inputs: compute it once per instance. */
let demoCache: WalletView | null = null;
/** The demo book is pinned to the jobs/Fed/CPI week of Dec 4–10, 2026. */
const DEMO_EVENTS = MACRO_EVENTS.filter((d) => d.releaseAt >= Date.UTC(2026, 11, 1) && d.releaseAt < Date.UTC(2026, 11, 15));
export function demoView(): WalletView {
  return (demoCache ??= buildWalletView(DEMO_ACCOUNT, DEMO_EVENTS, { label: "Demo wallet", source: "demo" }));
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

export async function getWalletView(address: string, now: number): Promise<Result<WalletView>> {
  if (address === DEMO_ADDRESS) return { ok: true, data: demoView(), sample: true };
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
const storeMemo = new Map<string, { at: number; p: Promise<unknown> }>();

async function readStore<T>(key: string): Promise<T | null> {
  const hit = storeMemo.get(key);
  const t = Date.now();
  if (hit && t - hit.at < STORE_TTL_MS) return hit.p as Promise<T | null>;
  const p = (async () => {
    try {
      return await getStore().getJSON<T>(key);
    } catch {
      return null; // storage not configured or unreachable: callers fall back to samples
    }
  })();
  storeMemo.set(key, { at: t, p });
  if (storeMemo.size > 200) storeMemo.delete(storeMemo.keys().next().value!);
  return p;
}

export async function getReceipt(slug: string): Promise<Result<Receipt> | null> {
  const event = await getEvent(slug);
  if (!event) return null;
  const receipt = await readStore<EventReceipt>(KEYS.receipt(slug));
  if (receipt) return { ok: true, data: receiptFromReceipt(event, receipt) };
  const snap = await readStore<EventSnapshot>(KEYS.snapshot(slug));
  if (snap) return { ok: true, data: receiptFromSnapshot(event, snap) };
  return { ok: true, data: sampleReceipt(event), sample: true };
}

export async function getBoard(slug: string): Promise<{ data: BoardStats; sample: boolean } | null> {
  const event = await getEvent(slug);
  if (!event) return null;
  const snap = await readStore<EventSnapshot>(KEYS.snapshot(slug));
  if (snap) return { data: boardFromAggregate(snap.board, snap.takenAt), sample: false };
  return { data: sampleBoard(), sample: true };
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

/** True once the receipts loop has settled this event. */
export async function hasReceipt(slug: string): Promise<boolean> {
  return (await readStore<EventReceipt>(KEYS.receipt(slug))) !== null;
}

export async function getCalibration(): Promise<{ data: Calibration; sample: boolean }> {
  const tally = await readStore<CalibrationTally>(KEYS.calibration());
  if (tally) return { data: calibrationFromTally(tally, macroSlate), sample: false };
  return { data: emptyCalibration(macroSlate), sample: true };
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
