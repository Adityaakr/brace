/**
 * Restore reminders: register after a Timeout cut, send the one-tap restore
 * link when the window closes, read it back on the restore ticket.
 *
 * Storage (the shared Brace store; every write is a whole new document):
 *   timeout/rem/<event>/<offset>/<id>.json   the reminder, filed under the slot it fires in
 *   timeout/ids/<id>.json                    { event, offset }: where an id's reminder lives
 *   timeout/sig/<cutSignature>.json          { id }: one reminder per cut, so a retried POST is idempotent
 *   timeout/slot/<event>/<offset>.json       what that slot's sends did (SlotMarker)
 *   timeout/restored/<id>.json               the restore's signature, once the trader signed it
 *
 * Cost: the minute job knows which slots are due from the event list alone
 * (release + 30, 60 or 120 minutes, for three hours), so an idle minute does
 * no storage I/O. A due slot costs one marker read; until it is done, one list
 * plus one read per reminder in it, then one marker write.
 */
import { channelsAvailable, type Senders, type SendResult } from "@/lib/alerts/channels";
import { getSubscription, isId, newId, checkToken, tokenFor } from "@/lib/alerts/store";
import type { AlertMessage, PushTarget } from "@/lib/alerts/types";
import type { Store } from "@/lib/receipts/store";
import type { EventDef } from "@/lib/types";
import { RESTORE_OFFSETS, type ChannelChoice, type Reminder, type RestoreOffset, type RestoreReport, type Slot, type SlotMarker } from "./types";

export class RestoreInputError extends Error {}

export const RK = {
  reminder: (eventId: string, offset: number, id: string) => `timeout/rem/${eventId}/${offset}/${id}.json`,
  slotDir: (eventId: string, offset: number) => `timeout/rem/${eventId}/${offset}/`,
  id: (id: string) => `timeout/ids/${id}.json`,
  sig: (sig: string) => `timeout/sig/${sig}.json`,
  slot: (eventId: string, offset: number) => `timeout/slot/${eventId}/${offset}.json`,
  restored: (id: string) => `timeout/restored/${id}.json`,
};

const MIN = 60_000;
/** A slot keeps retrying failed sends this long after it opens. */
export const RETRY_SPAN_MS = 3 * 60 * MIN;
/** How long after its slot opens an unconfirmed reminder can still be confirmed and sent. */
export const UNCONFIRMED_GRACE_MS = 15 * MIN;
/** Sends tried per reminder before it is reported as failed. */
export const MAX_ATTEMPTS = 5;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const SYMBOL = /^[A-Z0-9]{1,16}$/;
const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;

export interface RegisterInput {
  wallet: string;
  symbol: string;
  subaccountIndex: number;
  side: "long" | "short";
  originalSize: number;
  cutSize: number;
  targetLeverage: number;
  slippageBps: number;
  eventId: string;
  offsetMin: RestoreOffset;
  cutSignature: string;
  channel: ChannelChoice;
}

const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : NaN);

export function parseRegister(raw: unknown): RegisterInput {
  const o = (raw ?? {}) as Record<string, unknown>;
  const fail = (m: string): never => {
    throw new RestoreInputError(m);
  };
  if (typeof o.wallet !== "string" || !BASE58.test(o.wallet)) fail("wallet must be a Solana address");
  if (typeof o.symbol !== "string" || !SYMBOL.test(o.symbol)) fail("symbol is not a Phoenix market");
  const sub = num(o.subaccountIndex);
  if (!Number.isInteger(sub) || sub < 0 || sub > 255) fail("subaccountIndex must be 0-255");
  if (o.side !== "long" && o.side !== "short") fail("side must be long or short");
  const original = num(o.originalSize);
  const cut = num(o.cutSize);
  if (!(original > 0)) fail("originalSize must be positive");
  if (!(cut > 0) || cut > original * (1 + 1e-9)) fail("cutSize must be positive and no more than the original size");
  const lev = num(o.targetLeverage);
  if (!(lev >= 0 && lev <= 200)) fail("targetLeverage must be 0-200");
  const slip = num(o.slippageBps);
  if (!Number.isInteger(slip) || slip < 1 || slip > 500) fail("slippageBps must be 1-500");
  if (typeof o.eventId !== "string" || !/^[a-z0-9][a-z0-9-]{1,80}$/.test(o.eventId)) fail("eventId is not an event");
  const off = num(o.offsetMin);
  if (!(RESTORE_OFFSETS as readonly number[]).includes(off)) fail(`offsetMin must be one of ${RESTORE_OFFSETS.join(", ")}`);
  if (typeof o.cutSignature !== "string" || !SIG.test(o.cutSignature)) fail("cutSignature must be a transaction signature");
  const c = (o.channel ?? {}) as Record<string, unknown>;
  let channel: ChannelChoice;
  if (c.kind === "rule" && typeof c.id === "string" && typeof c.token === "string") channel = { kind: "rule", id: c.id, token: c.token };
  else if (c.kind === "telegram") channel = { kind: "telegram" };
  else if (c.kind === "email" && typeof c.email === "string" && EMAIL.test(c.email.trim())) channel = { kind: "email", email: c.email.trim().toLowerCase() };
  else if (c.kind === "webpush") {
    const p = c.push as PushTarget | undefined;
    let proto = "";
    try {
      proto = new URL(p?.endpoint ?? "").protocol;
    } catch {}
    if (!p || proto !== "https:" || typeof p.keys?.p256dh !== "string" || typeof p.keys?.auth !== "string" || p.endpoint.length > 1000)
      fail("push must be a browser PushSubscription");
    channel = { kind: "webpush", push: { endpoint: p!.endpoint, keys: { p256dh: p!.keys.p256dh, auth: p!.keys.auth } } };
  } else return fail("Pick where to send the restore: this browser, Telegram, email or one of your alert rules.");
  return {
    wallet: o.wallet as string,
    symbol: o.symbol as string,
    subaccountIndex: sub,
    side: o.side as "long" | "short",
    originalSize: original,
    cutSize: Math.min(cut, original),
    targetLeverage: lev,
    slippageBps: slip,
    eventId: o.eventId as string,
    offsetMin: off as RestoreOffset,
    cutSignature: o.cutSignature as string,
    channel,
  };
}

export interface RegisterResult {
  id: string;
  restoreAt: number;
  /** The restore ticket; the minute job sends the same link. */
  url: string;
  confirmed: boolean;
  /** The window already closed: open `url` now. */
  due: boolean;
  next: { kind: "none" } | { kind: "check-email" } | { kind: "open-telegram"; url: string };
}

export interface RegisterDeps {
  store: Store;
  events: EventDef[];
  senders: Senders;
  baseUrl: string;
  env?: Record<string, string | undefined>;
  now?: number;
}

export const restoreUrl = (baseUrl: string, r: Pick<Reminder, "id" | "wallet">) =>
  `${baseUrl}/w/${encodeURIComponent(r.wallet)}/restore/${r.id}?t=${tokenFor(r.id, "restore")}`;

const linkAction = (baseUrl: string, id: string, action: "confirm" | "cancel") =>
  `${baseUrl}/api/timeout/remind?id=${id}&do=${action}&t=${tokenFor(id, action === "confirm" ? "rem-confirm" : "restore")}`;

/** Store a reminder for a cut that landed; idempotent per cut signature. */
export async function registerReminder(input: RegisterInput, deps: RegisterDeps): Promise<RegisterResult> {
  const now = deps.now ?? Date.now();
  const env = deps.env ?? process.env;
  const event = deps.events.find((e) => e.id === input.eventId);
  if (!event) throw new RestoreInputError("That event is not on Brace's calendar.");
  const restoreAt = event.releaseAt + input.offsetMin * MIN;

  const prior = await deps.store.getJSON<{ id: string }>(RK.sig(input.cutSignature));
  if (prior) {
    const r = await readReminder(deps.store, prior.id);
    if (r) return resultFor(r, deps.baseUrl, now, env);
  }

  const avail = channelsAvailable(env);
  let channel: Reminder["channel"];
  let target: Reminder["target"];
  let confirmed: boolean;
  switch (input.channel.kind) {
    case "rule": {
      const c = input.channel;
      const sub = checkToken(c.id, "unsub", c.token) ? await getSubscription(deps.store, c.id) : null;
      if (!sub || sub.wallet !== input.wallet) throw new RestoreInputError("That alert rule is not on this device any more. Pick another channel.");
      if (!sub.confirmed || sub.target === null) throw new RestoreInputError("That alert rule is not confirmed yet. Pick another channel.");
      ({ channel, target } = sub);
      confirmed = true;
      break;
    }
    case "webpush":
      if (!avail.webpush) throw new RestoreInputError("Browser notifications are not set up on this deployment yet.");
      channel = "webpush";
      target = input.channel.push;
      confirmed = true;
      break;
    case "telegram":
      if (!avail.telegram) throw new RestoreInputError("Telegram is not set up on this deployment yet.");
      channel = "telegram";
      target = null;
      confirmed = false;
      break;
    case "email":
      if (!avail.email) throw new RestoreInputError("Email is not set up on this deployment yet.");
      channel = "email";
      target = input.channel.email;
      confirmed = false;
      break;
  }

  const r: Reminder = {
    id: newId(now),
    wallet: input.wallet,
    symbol: input.symbol,
    subaccountIndex: input.subaccountIndex,
    side: input.side,
    originalSize: input.originalSize,
    cutSize: input.cutSize,
    targetLeverage: input.targetLeverage,
    slippageBps: input.slippageBps,
    eventId: event.id,
    eventTitle: event.title,
    eventShort: event.short,
    releaseAt: event.releaseAt,
    offsetMin: input.offsetMin,
    restoreAt,
    cutSignature: input.cutSignature,
    channel,
    target,
    confirmed,
    createdAt: now,
  };
  await writeReminder(deps.store, r);
  await deps.store.putJSON(RK.id(r.id), { eventId: r.eventId, offsetMin: r.offsetMin });
  await deps.store.putJSON(RK.sig(r.cutSignature), { id: r.id });

  if (r.channel === "email" && deps.senders.email) {
    await deps.senders.email([
      {
        kind: "restore",
        subId: r.id,
        channel: "email",
        eventId: r.eventId,
        title: `Confirm your ${r.symbol} restore reminder`,
        body: `Timeout cut your ${r.symbol} ${r.side} before ${r.eventTitle}. Confirm this address and we'll email your one-tap restore when the window closes. If this wasn't you, ignore this email.`,
        url: linkAction(deps.baseUrl, r.id, "confirm"),
        lines: [],
        to: target as string,
        unsubscribeUrl: linkAction(deps.baseUrl, r.id, "cancel"),
      },
    ]);
  }
  return resultFor(r, deps.baseUrl, now, env);
}

function resultFor(r: Reminder, baseUrl: string, now: number, env: Record<string, string | undefined>): RegisterResult {
  const next: RegisterResult["next"] =
    r.confirmed
      ? { kind: "none" }
      : r.channel === "email"
        ? { kind: "check-email" }
        : { kind: "open-telegram", url: `https://t.me/${env.TELEGRAM_BOT_USERNAME ?? ""}?start=r${r.id}_${tokenFor(r.id, "telegram")}` };
  return { id: r.id, restoreAt: r.restoreAt, url: restoreUrl(baseUrl, r), confirmed: r.confirmed, due: now >= r.restoreAt, next };
}

async function writeReminder(store: Store, r: Reminder) {
  await store.putJSON(RK.reminder(r.eventId, r.offsetMin, r.id), r);
}

export async function readReminder(store: Store, id: string): Promise<Reminder | null> {
  if (!isId(id)) return null;
  const at = await store.getJSON<{ eventId: string; offsetMin: number }>(RK.id(id));
  return at ? store.getJSON<Reminder>(RK.reminder(at.eventId, at.offsetMin, id)) : null;
}

/** The restore ticket's read: the reminder, if the link's token is right. */
export async function reminderFor(store: Store, id: string, token: string): Promise<Reminder | null> {
  return checkToken(id, "restore", token) ? readReminder(store, id) : null;
}

/** Email confirm link. */
export async function confirmReminder(store: Store, id: string, token: string): Promise<Reminder | null> {
  if (!checkToken(id, "rem-confirm", token)) return null;
  const r = await readReminder(store, id);
  if (!r) return null;
  const next = { ...r, confirmed: true };
  await writeReminder(store, next);
  return next;
}

/** Cancel link: the reminder stays readable for the ticket but will not be sent. */
export async function cancelReminder(store: Store, id: string, token: string): Promise<boolean> {
  if (!checkToken(id, "restore", token)) return false;
  const r = await readReminder(store, id);
  if (!r) return false;
  await writeReminder(store, { ...r, target: null, confirmed: false });
  return true;
}

/** Telegram `/start r<id>_<token>`: bind the chat to one restore reminder. */
export async function bindReminderTelegram(store: Store, startArg: string, chatId: number | string): Promise<boolean> {
  const m = /^r([0-9a-z]{9}[0-9a-f]{12})_([A-Za-z0-9_-]{32})$/.exec(startArg.trim());
  if (!m || !checkToken(m[1]!, "telegram", m[2]!)) return false;
  const r = await readReminder(store, m[1]!);
  if (!r || r.channel !== "telegram") return false;
  await writeReminder(store, { ...r, target: String(chatId), confirmed: true });
  return true;
}

/** Record the restore the trader signed, so the ticket shows it done. */
export async function markRestored(store: Store, id: string, token: string, signature: string, now = Date.now()): Promise<boolean> {
  if (!checkToken(id, "restore", token) || !SIG.test(signature)) return false;
  await store.putJSON(RK.restored(id), { signature, at: now });
  return true;
}

export async function restoredOf(store: Store, id: string): Promise<{ signature: string; at: number } | null> {
  return isId(id) ? store.getJSON(RK.restored(id)) : null;
}

/** Slots open at `now`: an event's release plus an offset, until the retry span runs out. Pure. */
export function dueSlots(events: EventDef[], now: number): Slot[] {
  const out: Slot[] = [];
  for (const e of events) {
    if (e.releaseAt > now || e.releaseAt + 120 * MIN + RETRY_SPAN_MS < now) continue;
    for (const off of RESTORE_OFFSETS) {
      const at = e.releaseAt + off * MIN;
      if (now >= at && now <= at + RETRY_SPAN_MS) out.push({ eventId: e.id, offsetMin: off, at });
    }
  }
  return out;
}

const fmtSize = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toPrecision(3));
const fmtLev = (x: number) => `${x >= 10 ? x.toFixed(0) : x.toFixed(1)}x`;

export function restoreMessage(r: Reminder, baseUrl: string): AlertMessage {
  const url = `${restoreUrl(baseUrl, r)}&utm_source=timeout&utm_medium=${r.channel}`;
  return {
    kind: "restore",
    subId: r.id,
    channel: r.channel,
    eventId: r.eventId,
    title: `Restore your ${r.symbol} ${r.side}: the ${r.eventShort} window has closed`,
    body: `Timeout cut ${fmtSize(r.cutSize)} ${r.symbol} before ${r.eventTitle}. One tap buys it back with a ${(r.slippageBps / 100).toFixed(2)}% slippage cap; you review and sign. Skip it and your position stays near ${fmtLev(r.targetLeverage)}.`,
    url,
    lines: [],
  };
}

export interface SendDeps {
  store: Store;
  events: EventDef[];
  senders: Senders;
  baseUrl: string;
  now?: number;
}

/** Send every due restore link. Idempotent: a reminder is sent once; failures retry each run for three hours. */
export async function sendDueRestores(deps: SendDeps): Promise<RestoreReport & { exhausted: Reminder[] }> {
  const t0 = performance.now();
  const now = deps.now ?? Date.now();
  const report: RestoreReport & { exhausted: Reminder[] } = {
    slots: [],
    reminders: 0,
    sent: 0,
    failed: 0,
    storeReads: 0,
    storeWrites: 0,
    storeLists: 0,
    providerCalls: 0,
    ms: 0,
    exhausted: [],
  };
  for (const slot of dueSlots(deps.events, now)) {
    report.storeReads++;
    const marker = (await deps.store.getJSON<SlotMarker>(RK.slot(slot.eventId, slot.offsetMin))) ?? { at: now, done: false, sent: [], attempts: {}, failed: [] };
    if (marker.done) continue;
    report.slots.push(`${slot.eventId}+${slot.offsetMin}`);
    report.storeLists++;
    const keys = await deps.store.list(RK.slotDir(slot.eventId, slot.offsetMin));
    const sent = new Set(marker.sent);
    const failed = new Set(marker.failed);
    const pending: Reminder[] = [];
    for (const k of keys) {
      const id = k.slice(k.lastIndexOf("/") + 1, -5);
      if (sent.has(id) || failed.has(id)) continue;
      report.storeReads++;
      const r = await deps.store.getJSON<Reminder>(k);
      if (!r) continue;
      report.reminders++;
      if (!r.confirmed || r.target === null) {
        // Not confirmed (Telegram never started, email never clicked) or cancelled: nothing to
        // send. Give a late confirmation a few minutes, then stop listing the slot for it.
        if (now > slot.at + UNCONFIRMED_GRACE_MS) failed.add(r.id);
        continue;
      }
      pending.push(r);
    }
    const outbox = { email: [] as (AlertMessage & { to: string; unsubscribeUrl: string })[], webpush: [] as (AlertMessage & { to: PushTarget })[], telegram: [] as (AlertMessage & { to: string })[] };
    for (const r of pending) {
      const m = restoreMessage(r, deps.baseUrl);
      if (r.channel === "email") outbox.email.push({ ...m, to: r.target as string, unsubscribeUrl: linkAction(deps.baseUrl, r.id, "cancel") });
      else if (r.channel === "webpush") outbox.webpush.push({ ...m, to: r.target as PushTarget });
      else outbox.telegram.push({ ...m, to: r.target as string });
    }
    const results: SendResult[] = [];
    if (outbox.email.length && deps.senders.email) results.push(await deps.senders.email(outbox.email));
    if (outbox.webpush.length && deps.senders.webpush) results.push(await deps.senders.webpush(outbox.webpush));
    if (outbox.telegram.length && deps.senders.telegram) results.push(await deps.senders.telegram(outbox.telegram));
    const ok = new Set(results.flatMap((r) => r.sent));
    const gone = new Set(results.flatMap((r) => r.gone));
    report.providerCalls += results.reduce((n, r) => n + r.providerCalls, 0);
    for (const r of pending) {
      if (ok.has(r.id)) {
        sent.add(r.id);
        report.sent++;
        continue;
      }
      const n = (marker.attempts[r.id] ?? 0) + 1;
      marker.attempts[r.id] = n;
      report.failed++;
      if (gone.has(r.id) || n >= MAX_ATTEMPTS) {
        failed.add(r.id);
        report.exhausted.push(r);
      }
    }
    const remaining = pending.filter((r) => !sent.has(r.id) && !failed.has(r.id)).length;
    const next: SlotMarker = {
      at: now,
      done: remaining === 0 && (keys.length === sent.size + failed.size || now > slot.at + RETRY_SPAN_MS - 2 * MIN),
      sent: [...sent],
      attempts: marker.attempts,
      failed: [...failed],
    };
    await deps.store.putJSON(RK.slot(slot.eventId, slot.offsetMin), next);
    report.storeWrites++;
  }
  report.ms = Math.round(performance.now() - t0);
  return report;
}
