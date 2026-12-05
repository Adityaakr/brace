/**
 * Production wiring for the minute job and the restore routes: the shared
 * store, env-configured senders, the live Phoenix book and the event lists.
 */
import { sendersFromEnv } from "@/lib/alerts/channels";
import { alertEvents } from "@/lib/alerts/events";
import { walletRisk } from "@/lib/alerts/risk";
import { siteUrl } from "@/lib/alerts/site";
import { allEvents } from "@/lib/events";
import { getMarkets, snapshotMarkets } from "@/lib/phoenix/markets";
import { getStore } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import { restoreEventsFrom, type MinuteDeps } from "./minute";

/** Macro slate plus earnings (from Phoenix's markets, or the bundled snapshot when Phoenix is down) plus the alert calendar. */
export async function restoreEvents(now: number): Promise<EventDef[]> {
  const markets = await getMarkets().catch(() => snapshotMarkets());
  return restoreEventsFrom(allEvents(markets.values(), now), alertEvents(now));
}

export async function minuteDeps(now = Date.now()): Promise<MinuteDeps> {
  return {
    store: getStore(),
    senders: sendersFromEnv(),
    baseUrl: siteUrl(),
    now,
    alerts: alertEvents(now),
    restoreEvents: await restoreEvents(now),
    risk: walletRisk,
  };
}
