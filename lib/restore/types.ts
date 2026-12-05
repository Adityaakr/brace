/**
 * Timeout v1: "Timeout cuts your leverage now. When the window closes, we'll
 * send you a one-tap restore."
 *
 * The cut is a reduce-only Phoenix order the trader signs. After it lands,
 * the browser registers a restore reminder: what the position was, how much
 * the cut removed, which release it sat out and where to send the link. When
 * the window closes, the minute job sends that link by browser push, Telegram
 * or email; it opens a restore ticket prefilled with the size and the
 * slippage cap. Nothing is ever sent on-chain by Brace: a skipped restore
 * leaves the lower leverage in place.
 */
import type { Channel, PushTarget } from "@/lib/alerts/types";
import type { Side } from "@/lib/types";

/** Minutes after the release when the restore link goes out (60 = the window's end). */
export const RESTORE_OFFSETS = [30, 60, 120] as const;
export type RestoreOffset = (typeof RESTORE_OFFSETS)[number];

export interface Reminder {
  /** Time-sortable id (lib/alerts/store newId). */
  id: string;
  /** Owner wallet of the Phoenix account. */
  wallet: string;
  symbol: string;
  /** 0 = cross; > 0 = the isolated subaccount the position lives in. */
  subaccountIndex: number;
  /** The position's side (the restore buys for a long, sells for a short). */
  side: Side;
  /** Position size before the cut, base units. */
  originalSize: number;
  /** Base units the cut removed (the fill, not the request). */
  cutSize: number;
  /** Leverage the cut aimed for, for the copy ("your position stays at 5.0x"). */
  targetLeverage: number;
  /** Slippage cap for the restore order, bps. */
  slippageBps: number;
  eventId: string;
  eventTitle: string;
  eventShort: string;
  releaseAt: number;
  offsetMin: RestoreOffset;
  /** releaseAt + offsetMin. */
  restoreAt: number;
  /** The cut's transaction signature (one reminder per cut). */
  cutSignature: string;
  channel: Channel;
  /** Push subscription, email address, or Telegram chat id (null until /start binds it). */
  target: string | PushTarget | null;
  /** Email needs one click; push, Telegram (after /start) and an existing confirmed alert rule are confirmed. */
  confirmed: boolean;
  createdAt: number;
}

/** Where a reminder goes: reuse a confirmed alert rule's channel, or a new one for this reminder only. */
export type ChannelChoice =
  | { kind: "rule"; id: string; token: string }
  | { kind: "webpush"; push: PushTarget }
  | { kind: "telegram" }
  | { kind: "email"; email: string };

/** One restore slot: an event's release plus one offset. */
export interface Slot {
  eventId: string;
  offsetMin: RestoreOffset;
  at: number;
}

/** What the slot's sends did; written once per run, done once every reminder is sent or out of retries. */
export interface SlotMarker {
  at: number;
  done: boolean;
  sent: string[];
  attempts: Record<string, number>;
  /** Reminders that ran out of retries or had no channel. */
  failed: string[];
}

export interface RestoreReport {
  slots: string[];
  reminders: number;
  sent: number;
  failed: number;
  storeReads: number;
  storeWrites: number;
  storeLists: number;
  providerCalls: number;
  ms: number;
}
