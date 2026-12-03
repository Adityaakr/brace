/**
 * The UI's only door to data. Pages call these functions; nothing else in
 * app/ imports provider code. Until the data layer lands this serves the demo
 * book and sample receipts; real wallets get an honest "unavailable" state.
 */
import type { BoardStats, Calibration, EventExposure, Receipt, SlateEvent, Wallet } from "./model";
import { DEMO_ADDRESS, DEMO_WALLET, EVENTS, demoExposures, sampleBoard, sampleCalibration, sampleReceipt } from "./mock";
import { isAddress } from "@/lib/phoenix/address";

export type Result<T> = { ok: true; data: T; sample?: boolean } | { ok: false; error: WalletError };

export type WalletError =
  | { kind: "invalid-address"; message: string }
  | { kind: "not-found"; message: string }
  | { kind: "upstream"; message: string; retryable: boolean };

export interface WalletView {
  wallet: Wallet;
  exposures: EventExposure[];
}

export async function getSlate(): Promise<SlateEvent[]> {
  return EVENTS;
}

/** Events still to come (or in their window), soonest first. */
export async function getUpcoming(now = Date.now()): Promise<SlateEvent[]> {
  const all = await getSlate();
  return all.filter((e) => new Date(e.windowEnd).getTime() > now).sort((a, b) => a.at.localeCompare(b.at));
}

export async function getEvent(slug: string): Promise<SlateEvent | null> {
  const all = await getSlate();
  return all.find((e) => e.slug === slug) ?? null;
}

export async function getWalletView(address: string): Promise<Result<WalletView>> {
  if (address === DEMO_ADDRESS) {
    return { ok: true, data: { wallet: DEMO_WALLET, exposures: demoExposures(DEMO_WALLET) }, sample: true };
  }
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
  return { data: sampleCalibration(), sample: true };
}
