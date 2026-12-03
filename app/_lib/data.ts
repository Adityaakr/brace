/**
 * The UI's only door to data. Pages call these functions; nothing else in
 * app/ imports provider code. Odds always come from lib/odds; positions come
 * from the demo book until the Phoenix client lands; receipts, board and
 * calibration are labelled samples until lib/receipts publishes.
 */
import { isAddress } from "@/lib/phoenix/address";
import { buildWalletView } from "./adapt";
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

/** Slate events don't change within a deploy: build once per server instance. */
let slateCache: SlateEvent[] | null = null;
function slate(): SlateEvent[] {
  return (slateCache ??= EVENT_DEFS.map((d) => toSlateEvent(d)));
}

export async function getSlate(): Promise<SlateEvent[]> {
  return slate();
}

/** Events still to come (or in their window), soonest first. */
export async function getUpcoming(now: number): Promise<SlateEvent[]> {
  return slate()
    .filter((e) => new Date(e.windowEnd).getTime() > now)
    .sort((a, b) => a.at.localeCompare(b.at));
}

export async function getEvent(slug: string): Promise<SlateEvent | null> {
  return slate().find((e) => e.slug === slug) ?? null;
}

/** The demo book is pure model output over fixed inputs: compute it once. */
let demoCache: WalletView | null = null;
export function demoView(): WalletView {
  return (demoCache ??= buildWalletView(DEMO_ACCOUNT, EVENT_DEFS, { label: "Demo wallet", source: "demo" }));
}

export async function getWalletView(address: string): Promise<Result<WalletView>> {
  if (address === DEMO_ADDRESS) return { ok: true, data: demoView(), sample: true };
  if (!isAddress(address)) {
    return { ok: false, error: { kind: "invalid-address", message: "That doesn't look like a Solana address." } };
  }
  return {
    ok: false,
    error: { kind: "upstream", message: "Live Phoenix positions are not connected in this build yet.", retryable: true },
  };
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
  return { data: emptyCalibration(slate()), sample: true };
}
