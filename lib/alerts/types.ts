/**
 * Pre-event alerts: "your SOL long has 9.4% liq odds into the jobs report in
 * 60 min", with a link to its ticket.
 *
 * Privacy: a subscription holds only what the user typed or granted for that
 * channel (an email address, a browser push endpoint, or a Telegram chat id),
 * the public wallet address to watch, and their alert preferences. No names,
 * no IPs, no positions. Unsubscribing writes a tombstone and the dispatcher
 * drops the record from its index.
 */
import type { EventKind } from "@/lib/types";

export type Channel = "webpush" | "email" | "telegram";

/**
 * Which liq odds a rule's line is measured against:
 *  - window: the 90-minute window around the release (30 min before to 60 after)
 *  - hold: from now through the end of that window, i.e. holding until the print is over
 */
export type Basis = "window" | "hold";

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface Subscription {
  /** Time-sortable id: base36 creation time + random. */
  id: string;
  channel: Channel;
  /** Email address, push subscription, or Telegram chat id (bound after /start). */
  target: string | PushTarget | null;
  /** Public Solana address whose Phoenix book is watched. */
  wallet: string;
  /** Minutes before each release to alert, e.g. [60, 15]. */
  leads: number[];
  /** Only alert when some position's liq odds through the event reach this. */
  minOdds: number;
  /** Event kinds to alert on; empty = all macro events. */
  kinds: EventKind[];
  /** Email needs a click to confirm; push and Telegram are confirmed by the grant itself. */
  confirmed: boolean;
  createdAt: number;
  /** Which odds `minOdds` is measured against; default "window" (rules made before rules existed). */
  basis?: Basis;
  /** Only these event ids ("Alert me before it" on one event); empty or absent = every event of `kinds`. */
  events?: string[];
  /** A paused rule keeps its channel but sends nothing. */
  paused?: boolean;
}

/** The fields a rule's owner can change after creating it. */
export type RulePatch = Partial<Pick<Subscription, "leads" | "minOdds" | "kinds" | "basis" | "events" | "paused">>;

/** A rule as its owner sees it: never the raw channel address. */
export interface RuleView {
  id: string;
  channel: Channel;
  /** "a•••@gmail.com", "Telegram chat", "This browser", or "Waiting for Telegram". */
  to: string;
  wallet: string;
  leads: number[];
  minOdds: number;
  basis: Basis;
  kinds: EventKind[];
  events: string[];
  paused: boolean;
  confirmed: boolean;
  createdAt: number;
}

/** One position line inside an alert. */
export interface AlertLine {
  symbol: string;
  side: "long" | "short";
  leverage: number;
  withEvent: number;
  quiet: number;
  /** Liq odds from now through the end of the event window (see Basis). */
  hold?: number;
  /** Neutralize ticket route key, `${symbol}-${subaccountIndex}` (lib/trade/seed positionKey). */
  ticketKey?: string;
}

export interface AlertMessage {
  /** What the message is, for its wording on each channel; default "alert". */
  kind?: "alert" | "restore" | "ops";
  subId: string;
  channel: Channel;
  eventId: string;
  title: string;
  body: string;
  url: string;
  lines: AlertLine[];
}

/** What a dispatch run did, for logs and docs/PERF.md. */
export interface DispatchReport {
  at: number;
  events: { id: string; lead: number }[];
  subscriptions: number;
  wallets: number;
  /** Wallet risk computations (one per distinct wallet, not per subscription). */
  riskComputations: number;
  sent: Record<Channel, number>;
  skippedBelowThreshold: number;
  failed: number;
  /** Provider API calls (email batches count once). */
  providerCalls: number;
  storeReads: number;
  storeWrites: number;
  ms: number;
}
