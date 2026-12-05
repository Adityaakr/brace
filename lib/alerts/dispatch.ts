/**
 * The pre-event alert run. Called by cron; idempotent and safe to call often:
 * an (event, lead) pair is alerted once, and a late or repeated run sends
 * nothing new.
 *
 * Cost shape for S subscriptions over W distinct wallets:
 *   store:     ~4 reads + new docs (incremental index) + 1 write per (event, lead)
 *   risk:      W account reads + W×positions closed-form odds (not S)
 *   providers: ceil(email/100) + push + telegram calls
 */
import type { Store } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import type { Senders, SendResult } from "./channels";
import { AK, deleteSubscription, refreshIndex, tokenFor, type IoCount } from "./store";
import type { AlertLine, AlertMessage, Basis, Channel, DispatchReport, PushTarget, Subscription } from "./types";

export const LEADS = [60, 15] as const;

/**
 * When each lead is due, in minutes before the release. Wide on purpose:
 * Vercel Hobby crons fire anywhere inside their hour and GitHub's backup
 * schedule drifts, so "1 hour before" means 20-90 minutes before.
 */
const DUE: Record<(typeof LEADS)[number], [number, number]> = { 60: [20, 90], 15: [0, 20] };

export type RiskFn = (wallet: string, event: EventDef, now: number) => Promise<AlertLine[]>;

/** The odds a rule's line is measured against (hold falls back to the window when unknown). */
export const oddsOf = (l: AlertLine, basis: Basis = "window") => (basis === "hold" ? (l.hold ?? l.withEvent) : l.withEvent);

/**
 * Does this rule hear about this event? A rule made for named events hears
 * only those; any other rule hears every broad event of its kinds.
 */
export function ruleWants(sub: Pick<Subscription, "events" | "kinds" | "paused">, event: EventDef, broad?: ReadonlySet<string>): boolean {
  if (sub.paused) return false;
  if (sub.events?.length) return sub.events.includes(event.id);
  if (broad && !broad.has(event.id)) return false;
  return sub.kinds.length === 0 || sub.kinds.includes(event.kind);
}

export interface DispatchDeps {
  store: Store;
  events: EventDef[];
  risk: RiskFn;
  senders: Senders;
  baseUrl: string;
  now?: number;
  /** Max wallets risk-scored in parallel. */
  concurrency?: number;
  /** Events every rule hears about; absent = all of `events` (lib/alerts/events.ts). */
  broad?: ReadonlySet<string>;
}

/** (event, lead) pairs due now; at most one lead per event, so a late run sends one alert, not two. */
export function dueSlots(events: EventDef[], now: number): { event: EventDef; lead: number }[] {
  const out: { event: EventDef; lead: number }[] = [];
  for (const event of events) {
    const mins = (event.releaseAt - now) / 60_000;
    const lead = LEADS.find((l) => mins > DUE[l][0] && mins <= DUE[l][1]);
    if (lead !== undefined) out.push({ event, lead });
  }
  return out;
}

const pct = (p: number) => (p >= 0.1 ? `${(p * 100).toFixed(0)}%` : p >= 0.01 ? `${(p * 100).toFixed(1)}%` : `${(p * 100).toFixed(2)}%`);

export function buildMessage(sub: Subscription, event: EventDef, minutesLeft: number, lines: AlertLine[], baseUrl: string): AlertMessage {
  const basis = sub.basis ?? "window";
  const worst = [...lines].sort((a, b) => oddsOf(b, basis) - oddsOf(a, basis));
  const top = worst[0];
  const m = Math.max(1, minutesLeft >= 15 ? Math.round(minutesLeft / 5) * 5 : Math.round(minutesLeft));
  const mins = m === 60 ? "1 hour" : m > 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`;
  const name = event.short || event.title;
  const lev = `${top.leverage >= 10 ? top.leverage.toFixed(0) : top.leverage.toFixed(1)}x`;
  const others = worst.length > 1 ? ` ${worst.length - 1} more position${worst.length > 2 ? "s" : ""} at risk.` : "";
  const hold = basis === "hold" && top.hold !== undefined;
  const title = hold
    ? `${top.symbol} ${top.side} ${lev}: ${pct(top.hold!)} liq odds holding through ${name}, in ${mins}`
    : `${top.symbol} ${top.side} ${lev}: ${pct(top.withEvent)} liq odds into ${name} in ${mins}`;
  const body = hold
    ? `Your ${top.symbol} ${top.side} at ${lev} has ${pct(top.hold!)} modeled liq odds from now until ${event.title}'s window closes, ${pct(top.withEvent)} of it in the 90 minutes around the release.${others} Cut, hedge or ride it: your ticket is ready.`
    : `Your ${top.symbol} ${top.side} at ${lev} has ${pct(top.withEvent)} modeled liq odds through ${event.title}, against ${pct(top.quiet)} on a quiet day.${others} Cut, hedge or ride it: your ticket is ready.`;
  // Straight to the riskiest position's Neutralize ticket when we know it; else the wallet's positions.
  const wallet = `${baseUrl}/w/${encodeURIComponent(sub.wallet)}`;
  const q = `?e=${encodeURIComponent(event.id)}&utm_source=alert&utm_medium=${sub.channel}`;
  const url = top.ticketKey ? `${wallet}/n/${encodeURIComponent(top.ticketKey)}${q}` : `${wallet}${q}#positions`;
  return { subId: sub.id, channel: sub.channel, eventId: event.id, title, body, url, lines: worst };
}

export async function dispatch(deps: DispatchDeps): Promise<DispatchReport> {
  const t0 = performance.now();
  const now = deps.now ?? Date.now();
  const io: IoCount = { reads: 0, writes: 0 };
  const report: DispatchReport = {
    at: now,
    events: [],
    subscriptions: 0,
    wallets: 0,
    riskComputations: 0,
    sent: { webpush: 0, email: 0, telegram: 0 },
    skippedBelowThreshold: 0,
    failed: 0,
    providerCalls: 0,
    storeReads: 0,
    storeWrites: 0,
    ms: 0,
  };
  const slots = dueSlots(deps.events, now);
  // Skip slots already done before touching the subscription index.
  const pending: typeof slots = [];
  for (const s of slots) {
    io.reads++;
    if (!(await deps.store.getJSON(AK.sent(s.event.id, s.lead)))) pending.push(s);
  }
  if (!pending.length) return finish(report, io, t0);
  const subs = (await refreshIndex(deps.store, io, now)).filter((s) => s.confirmed && s.target !== null);
  report.subscriptions = subs.length;

  const riskCache = new Map<string, Promise<AlertLine[]>>();
  const gone = new Set<string>();
  for (const { event, lead } of pending) {
    report.events.push({ id: event.id, lead });
    const audience = subs.filter((s) => s.leads.includes(lead) && ruleWants(s, event, deps.broad));
    const wallets = [...new Set(audience.map((s) => s.wallet))];
    report.wallets = Math.max(report.wallets, wallets.length);
    // One risk computation per wallet per event, bounded concurrency.
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(deps.concurrency ?? 4, wallets.length) }, async () => {
        while (i < wallets.length) {
          const w = wallets[i++];
          const key = `${w}|${event.id}`;
          if (!riskCache.has(key)) {
            report.riskComputations++;
            riskCache.set(key, deps.risk(w, event, now).catch(() => []));
          }
          await riskCache.get(key);
        }
      }),
    );
    const outbox: Record<Channel, (AlertMessage & { to: unknown; unsubscribeUrl: string })[]> = { webpush: [], email: [], telegram: [] };
    for (const sub of audience) {
      const lines = ((await riskCache.get(`${sub.wallet}|${event.id}`)) ?? []).filter((l) => oddsOf(l, sub.basis) >= sub.minOdds);
      if (!lines.length) {
        report.skippedBelowThreshold++;
        continue;
      }
      const msg = buildMessage(sub, event, (event.releaseAt - now) / 60_000, lines, deps.baseUrl);
      const unsubscribeUrl = `${deps.baseUrl}/api/alerts/unsubscribe?id=${sub.id}&t=${tokenFor(sub.id, "unsub")}`;
      outbox[sub.channel].push({ ...msg, to: sub.target, unsubscribeUrl });
    }
    const results: SendResult[] = [];
    if (outbox.email.length && deps.senders.email)
      results.push(await deps.senders.email(outbox.email.map((m) => ({ ...m, to: m.to as string }))));
    if (outbox.webpush.length && deps.senders.webpush)
      results.push(await deps.senders.webpush(outbox.webpush.map((m) => ({ ...m, to: m.to as PushTarget }))));
    if (outbox.telegram.length && deps.senders.telegram)
      results.push(await deps.senders.telegram(outbox.telegram.map((m) => ({ ...m, to: m.to as string }))));
    const channelOf = new Map(audience.map((s) => [s.id, s.channel]));
    const sentIds: string[] = [];
    for (const r of results) {
      report.providerCalls += r.providerCalls;
      report.failed += r.failed.length;
      for (const id of r.sent) {
        sentIds.push(id);
        const c = channelOf.get(id);
        if (c) report.sent[c]++;
      }
      for (const id of r.gone) gone.add(id);
    }
    await deps.store.putJSON(AK.sent(event.id, lead), { at: now, ids: sentIds });
    io.writes++;
  }
  for (const id of gone) {
    await deleteSubscription(deps.store, id, now);
    io.writes++;
  }
  return finish(report, io, t0);
}

function finish(r: DispatchReport, io: IoCount, t0: number): DispatchReport {
  r.storeReads = io.reads;
  r.storeWrites = io.writes;
  r.ms = Math.round(performance.now() - t0);
  return r;
}
