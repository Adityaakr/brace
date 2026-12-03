/**
 * The UI's only door to data. Pages call these functions; nothing else in
 * app/ imports provider code. Odds always come from lib/odds; live wallets
 * come from lib/phoenix (one upstream call per wallet, markets cached); the
 * slate is lib/events plus earnings from Phoenix market metadata; receipts,
 * board and calibration are labelled samples until lib/receipts publishes.
 */
import { earningsEvents, upcomingEvents } from "@/lib/events";
import { isAddress } from "@/lib/phoenix/address";
import { getMarkets } from "@/lib/phoenix/markets";
import { getAccount } from "@/lib/phoenix/trader";
import { HttpError } from "@/lib/receipts/io";
import type { EventDef } from "@/lib/types";
import { buildWalletView } from "./adapt";
import { requestNow } from "./time";
import { EVENT_DEFS, toSlateEvent } from "./events";
import { DEMO_ACCOUNT, DEMO_ADDRESS, emptyCalibration, sampleBoard, sampleReceipt } from "./mock";
import type { BoardStats, Calibration, EventExposure, Receipt, SlateEvent, Wallet } from "./model";

export type Result<T> = { ok: true; data: T; sample?: boolean } | { ok: false; error: WalletError };

export type WalletError =
  | { kind: "invalid-address"; message: string }
  | { kind: "not-found"; message: string }
  | { kind: "upstream"; message: string; retryable: boolean };

export interface WalletView {
  wallet: Wallet;
  exposures: EventExposure[];
}

/**
 * Event definitions: verified macro releases, plus earnings for equity perps
 * read from Phoenix market metadata (cached with the markets, 10 min) when a
 * request clock is supplied. Static callers (prerendered shells) get the macro
 * list only, so no page blocks on Phoenix. If Phoenix is unreachable the
 * slate degrades to the macro list.
 */
async function eventDefs(now?: number): Promise<EventDef[]> {
  if (now === undefined) return EVENT_DEFS;
  try {
    const markets = await getMarkets();
    return [...EVENT_DEFS, ...earningsEvents(markets.values(), now)].sort((a, b) => a.releaseAt - b.releaseAt);
  } catch {
    return EVENT_DEFS;
  }
}

/** Slate rows are pure functions of their EventDef: memoise by id. */
const slateRows = new Map<string, SlateEvent>();
function toRows(defs: EventDef[]): SlateEvent[] {
  return defs.map((d) => {
    let row = slateRows.get(d.id);
    if (!row) slateRows.set(d.id, (row = toSlateEvent(d)));
    return row;
  });
}

export async function getSlate(now?: number): Promise<SlateEvent[]> {
  return toRows(await eventDefs(now));
}

/** Events still to come (or in their window), soonest first. */
export async function getUpcoming(now: number): Promise<SlateEvent[]> {
  return (await getSlate(now))
    .filter((e) => new Date(e.windowEnd).getTime() > now)
    .sort((a, b) => a.at.localeCompare(b.at));
}

const EARNINGS_SLUG = /^earnings-[a-z0-9]+-(\d{4}-\d{2}-\d{2})$/;

export async function getEvent(slug: string): Promise<SlateEvent | null> {
  const macro = EVENT_DEFS.find((d) => d.id === slug);
  if (macro) return toRows([macro])[0]!;
  // Earnings slugs carry their date: look them up around it.
  const m = EARNINGS_SLUG.exec(slug);
  if (!m) return null;
  const def = (await eventDefs(Date.parse(`${m[1]}T12:00:00Z`))).find((d) => d.id === slug);
  return def ? toRows([def])[0]! : null;
}

/** The demo book is pure model output over fixed inputs: compute it once. */
let demoCache: WalletView | null = null;
const MACRO_ONLY = EVENT_DEFS.filter((d) => d.releaseAt >= Date.UTC(2026, 11, 1));
export function demoView(): WalletView {
  return (demoCache ??= buildWalletView(DEMO_ACCOUNT, MACRO_ONLY, { label: "Demo wallet", source: "demo" }));
}

export async function getWalletView(address: string, at?: number): Promise<Result<WalletView>> {
  if (address === DEMO_ADDRESS) return { ok: true, data: demoView(), sample: true };
  if (!isAddress(address)) {
    return { ok: false, error: { kind: "invalid-address", message: "That doesn't look like a Solana address." } };
  }
  try {
    const now = at ?? (await requestNow());
    const [account, defs] = await Promise.all([getAccount(address), eventDefs(now)]);
    if (account.empty) {
      return {
        ok: false,
        error: { kind: "not-found", message: "This wallet has no Phoenix trader account yet." },
      };
    }
    // Upcoming and in-window events (earnings only for symbols this wallet
    // holds), plus the most recent finished macro release so the page can
    // link its receipt.
    const held = new Set(account.positions.map((p) => p.symbol));
    const relevant = defs.filter((d) => d.kind !== "earnings" || (d.symbol !== undefined && held.has(d.symbol)));
    const live = upcomingEvents(relevant, now);
    const done = relevant.filter((d) => d.kind !== "earnings" && !live.includes(d)).slice(-1);
    const view = buildWalletView(account, [...done, ...live], { source: "phoenix" });
    return { ok: true, data: view };
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 0;
    const retryable = status === 0 || status === 408 || status === 429 || status >= 500;
    return {
      ok: false,
      error: {
        kind: "upstream",
        message: retryable
          ? "Phoenix did not answer in time. Your positions are fine; try again in a moment."
          : `Phoenix rejected the request (HTTP ${status}).`,
        retryable,
      },
    };
  }
}

export async function getReceipt(slug: string): Promise<Result<Receipt> | null> {
  const event = await getEvent(slug);
  if (!event) return null;
  return { ok: true, data: sampleReceipt(event), sample: true };
}

export async function getBoard(slug: string): Promise<{ data: BoardStats; sample: boolean } | null> {
  const event = await getEvent(slug);
  if (!event) return null;
  return { data: sampleBoard(), sample: true };
}

export async function getCalibration(): Promise<{ data: Calibration; sample: boolean }> {
  return { data: emptyCalibration(await getSlate()), sample: true };
}
