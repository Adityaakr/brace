/**
 * The minute job: everything Brace sends on a clock, in one idempotent run
 * that is safe to call every minute (or every five, or late).
 *
 *  1. Alert rules: for each release 60 or 15 minutes out, score each watched
 *     wallet once and message every rule whose line it crosses.
 *  2. Timeout restores: when a window closes (release + 30, 60 or 120 min),
 *     send each reminder's one-tap restore link; retry failures for 3 hours.
 *  3. Failure alert to the operator when a restore runs out of retries or a
 *     step throws.
 *
 * Which releases are due is worked out from the event list alone, so an
 * idle minute (almost all of them) reads and writes nothing.
 */
import type { Senders } from "@/lib/alerts/channels";
import { dispatch, type RiskFn } from "@/lib/alerts/dispatch";
import type { AlertEvents } from "@/lib/alerts/events";
import type { DispatchReport } from "@/lib/alerts/types";
import { sendOpsAlert, type OpsMessage } from "@/lib/receipts/ops";
import type { Store } from "@/lib/receipts/store";
import { sendDueRestores } from "@/lib/restore/service";
import type { RestoreReport } from "@/lib/restore/types";
import type { EventDef } from "@/lib/types";

export interface MinuteDeps {
  store: Store;
  senders: Senders;
  baseUrl: string;
  now: number;
  alerts: AlertEvents;
  /** Events a Timeout can sit out: the macro slate, earnings, and the alert events. */
  restoreEvents: EventDef[];
  risk: RiskFn;
  /** Operator failure alerts; default lib/receipts/ops (Telegram, webhook, email; one per key per 6 h). */
  ops?: (a: OpsMessage) => Promise<unknown>;
}

export interface MinuteReport {
  at: string;
  alerts: DispatchReport | { error: string };
  restores: Omit<RestoreReport, "exhausted"> | { error: string };
  ok: boolean;
}

export async function runMinute(deps: MinuteDeps): Promise<MinuteReport> {
  const ops =
    deps.ops ??
    ((a: OpsMessage) => {
      console.error(`[ops] ${a.title}: ${a.body}`);
      return sendOpsAlert(a, { store: deps.store, now: deps.now });
    });
  const [alerts, restores] = await Promise.all([
    dispatch({ store: deps.store, events: deps.alerts.events, broad: deps.alerts.broad, risk: deps.risk, senders: deps.senders, baseUrl: deps.baseUrl, now: deps.now }).catch(
      async (err: unknown) => {
        const error = err instanceof Error ? err.message : String(err);
        await ops({ key: "minute:alerts", title: "Alert run failed", body: error }).catch(() => {});
        return { error };
      },
    ),
    sendDueRestores({ store: deps.store, events: deps.restoreEvents, senders: deps.senders, baseUrl: deps.baseUrl, now: deps.now }).catch(async (err: unknown) => {
      const error = err instanceof Error ? err.message : String(err);
      await ops({ key: "minute:restores", title: "Timeout restore run failed", body: error }).catch(() => {});
      return { error };
    }),
  ]);
  if (!("error" in restores) && restores.exhausted.length) {
    const r = restores.exhausted;
    await ops({
      key: `restore-failed:${r.map((x) => x.id).join(",").slice(0, 80)}`,
      title: `${r.length} Timeout restore link${r.length > 1 ? "s" : ""} could not be delivered`,
      body: r.map((x) => `${x.symbol} ${x.side} (${x.wallet.slice(0, 4)}…) after ${x.eventShort} by ${x.channel}`).join("; "),
    }).catch(() => {});
  }
  let restoresOut: MinuteReport["restores"] = restores;
  if (!("error" in restores)) {
    const { slots, reminders, sent, failed, storeReads, storeWrites, storeLists, providerCalls, ms } = restores;
    restoresOut = { slots, reminders, sent, failed, storeReads, storeWrites, storeLists, providerCalls, ms };
  }
  return { at: new Date(deps.now).toISOString(), alerts, restores: restoresOut, ok: !("error" in alerts) && !("error" in restores) };
}

/** Events a Timeout can sit out, deduplicated by id (macro and earnings first, then the alert calendar). */
export function restoreEventsFrom(slate: EventDef[], alerts: AlertEvents): EventDef[] {
  const byId = new Map<string, EventDef>();
  for (const e of [...slate, ...alerts.events]) if (!byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()];
}
