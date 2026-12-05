/**
 * Subscribe / confirm / unsubscribe / Telegram binding. Validation lives here
 * so routes stay thin and tests cover the rules.
 */
import { MACRO_EVENTS } from "@/lib/events";
import type { Store } from "@/lib/receipts/store";
import type { EventKind } from "@/lib/types";
import { channelsAvailable, type Senders } from "./channels";
import { LEADS } from "./dispatch";
import { checkToken, createSubscription, deleteSubscription, getSubscription, newId, patchSubscription, tokenFor } from "./store";
import type { Basis, Channel, PushTarget, RulePatch, RuleView, Subscription } from "./types";

export class AlertInputError extends Error {}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const KINDS: EventKind[] = ["jobs", "cpi", "fomc", "fomc-presser", "pce", "gdp", "earnings", "other"];

export interface SubscribeInput {
  channel: Channel;
  wallet: string;
  email?: string;
  push?: PushTarget;
  leads?: number[];
  minOdds?: number;
  kinds?: EventKind[];
  basis?: Basis;
  events?: string[];
}

const EVENT_ID = /^[a-z0-9][a-z0-9-]{1,80}$/;
/** Odds lines a rule may use: 0.5% to 50%. */
export const MIN_LINE = 0.005;
export const MAX_LINE = 0.5;
const MAX_EVENTS = 12;

/** The rule fields shared by subscribe and edit. Throws AlertInputError; undefined fields stay undefined. */
function parseRuleFields(o: Record<string, unknown>): RulePatch {
  const out: RulePatch = {};
  if (o.leads !== undefined) {
    const leads = o.leads;
    if (!Array.isArray(leads) || !leads.length || leads.some((l) => !(LEADS as readonly number[]).includes(l as number)))
      throw new AlertInputError(`leads must be a subset of ${LEADS.join(", ")} minutes`);
    out.leads = [...new Set(leads as number[])].sort((a, b) => b - a);
  }
  if (o.minOdds !== undefined) {
    const m = o.minOdds;
    if (typeof m !== "number" || !(m >= MIN_LINE && m <= MAX_LINE)) throw new AlertInputError("The odds line must be between 0.5% and 50%.");
    out.minOdds = Math.round(m * 10_000) / 10_000;
  }
  if (o.kinds !== undefined) {
    const kinds = o.kinds;
    if (!Array.isArray(kinds) || kinds.some((k) => !KINDS.includes(k as EventKind))) throw new AlertInputError("kinds has an unknown event kind");
    out.kinds = [...new Set(kinds as EventKind[])];
  }
  if (o.basis !== undefined) {
    if (o.basis !== "window" && o.basis !== "hold") throw new AlertInputError("basis must be window or hold");
    out.basis = o.basis;
  }
  if (o.events !== undefined) {
    const ev = o.events;
    if (!Array.isArray(ev) || ev.length > MAX_EVENTS || ev.some((e) => typeof e !== "string" || !EVENT_ID.test(e)))
      throw new AlertInputError(`events must be up to ${MAX_EVENTS} event ids`);
    out.events = [...new Set(ev as string[])];
  }
  if (o.paused !== undefined) {
    if (typeof o.paused !== "boolean") throw new AlertInputError("paused must be true or false");
    out.paused = o.paused;
  }
  return out;
}

/** An edit to an existing rule: only rule fields, at least one. */
export function parseRulePatch(raw: unknown): RulePatch {
  const o = (raw ?? {}) as Record<string, unknown>;
  const p = parseRuleFields(o);
  if (!Object.keys(p).length) throw new AlertInputError("Nothing to change.");
  return p;
}

export function parseSubscribe(raw: unknown, env: Record<string, string | undefined> = process.env): SubscribeInput {
  const o = (raw ?? {}) as Record<string, unknown>;
  const avail = channelsAvailable(env);
  const channel = o.channel as Channel;
  if (channel !== "webpush" && channel !== "email" && channel !== "telegram") throw new AlertInputError("channel must be webpush, email or telegram");
  if (!avail[channel]) throw new AlertInputError(`${channel === "webpush" ? "Browser" : channel === "email" ? "Email" : "Telegram"} alerts are not set up on this deployment yet.`);
  if (typeof o.wallet !== "string" || !BASE58.test(o.wallet)) throw new AlertInputError("wallet must be a Solana address");
  const rule = parseRuleFields({ leads: o.leads, minOdds: o.minOdds, kinds: o.kinds, basis: o.basis, events: o.events });
  const out: SubscribeInput = {
    channel,
    wallet: o.wallet,
    leads: rule.leads ?? [60],
    minOdds: rule.minOdds ?? 0.02,
    kinds: rule.kinds ?? [],
    basis: rule.basis ?? "window",
    events: rule.events ?? [],
  };
  if (channel === "email") {
    if (typeof o.email !== "string" || !EMAIL.test(o.email.trim())) throw new AlertInputError("Enter a valid email address.");
    out.email = o.email.trim().toLowerCase();
  }
  if (channel === "webpush") {
    const p = o.push as PushTarget | undefined;
    let host = "";
    try {
      host = new URL(p?.endpoint ?? "").protocol;
    } catch {}
    if (!p || host !== "https:" || typeof p.keys?.p256dh !== "string" || typeof p.keys?.auth !== "string" || p.endpoint.length > 1000)
      throw new AlertInputError("push must be a browser PushSubscription");
    out.push = { endpoint: p.endpoint, keys: { p256dh: p.keys.p256dh, auth: p.keys.auth } };
  }
  return out;
}

export interface SubscribeResult {
  id: string;
  /** Capability to read, edit, pause and delete this rule (the same token its unsubscribe link carries). */
  token: string;
  confirmed: boolean;
  /** What the user must do next, if anything. */
  next: { kind: "none" } | { kind: "check-email" } | { kind: "open-telegram"; url: string };
  unsubscribeUrl: string;
}

export async function subscribe(
  input: SubscribeInput,
  deps: { store: Store; senders: Senders; baseUrl: string; env?: Record<string, string | undefined>; now?: number },
): Promise<SubscribeResult> {
  const now = deps.now ?? Date.now();
  const env = deps.env ?? process.env;
  const id = newId(now);
  const sub: Subscription = {
    id,
    channel: input.channel,
    target: input.channel === "email" ? input.email! : input.channel === "webpush" ? input.push! : null,
    wallet: input.wallet,
    leads: input.leads ?? [60],
    minOdds: input.minOdds ?? 0.02,
    kinds: input.kinds ?? [],
    basis: input.basis ?? "window",
    events: input.events ?? [],
    paused: false,
    // The browser permission prompt is the consent for push; email and Telegram need a click.
    confirmed: input.channel === "webpush",
    createdAt: now,
  };
  await createSubscription(deps.store, sub);
  const unsubscribeUrl = `${deps.baseUrl}/api/alerts/unsubscribe?id=${id}&t=${tokenFor(id, "unsub")}`;
  if (input.channel === "email" && deps.senders.email) {
    const confirmUrl = `${deps.baseUrl}/api/alerts/confirm?id=${id}&t=${tokenFor(id, "confirm")}`;
    const next = MACRO_EVENTS.find((e) => e.releaseAt > now);
    await deps.senders.email([
      {
        subId: id,
        channel: "email",
        eventId: "confirm",
        title: "Confirm your Brace Markets alerts",
        body: `Click below to get liq-odds alerts for ${input.wallet.slice(0, 4)}…${input.wallet.slice(-4)} before ${next ? next.title : "each macro release"}. If this wasn't you, ignore this email.`,
        url: confirmUrl,
        lines: [],
        to: input.email!,
        unsubscribeUrl,
      },
    ]);
    return { id, token: tokenFor(id, "unsub"), confirmed: false, next: { kind: "check-email" }, unsubscribeUrl };
  }
  if (input.channel === "telegram") {
    const bot = env.TELEGRAM_BOT_USERNAME ?? "";
    return { id, token: tokenFor(id, "unsub"), confirmed: false, next: { kind: "open-telegram", url: `https://t.me/${bot}?start=${id}_${tokenFor(id, "telegram")}` }, unsubscribeUrl };
  }
  return { id, token: tokenFor(id, "unsub"), confirmed: true, next: { kind: "none" }, unsubscribeUrl };
}

/** "a•••@gmail.com": enough for the owner to recognise, never the whole address. */
export function maskEmail(e: string): string {
  const [user, host] = e.split("@");
  return `${user!.slice(0, 1)}•••@${host ?? ""}`;
}

export function viewOf(sub: Subscription): RuleView {
  const to =
    sub.channel === "email"
      ? maskEmail(String(sub.target ?? ""))
      : sub.channel === "telegram"
        ? sub.target
          ? "Telegram chat"
          : "Waiting for Telegram"
        : "This browser";
  return {
    id: sub.id,
    channel: sub.channel,
    to,
    wallet: sub.wallet,
    leads: sub.leads,
    minOdds: sub.minOdds,
    basis: sub.basis ?? "window",
    kinds: sub.kinds,
    events: sub.events ?? [],
    paused: sub.paused ?? false,
    confirmed: sub.confirmed,
    createdAt: sub.createdAt,
  };
}

/** The rules a device holds capabilities for; unknown, deleted or wrongly signed ones are left out. */
export async function readRules(store: Store, refs: { id: string; token: string }[]): Promise<RuleView[]> {
  const ok = refs.slice(0, 24).filter((r) => checkToken(r.id, "unsub", r.token));
  const subs = await Promise.all(ok.map((r) => getSubscription(store, r.id)));
  return subs.flatMap((s) => (s ? [viewOf(s)] : []));
}

/** Edit one rule with its capability token. Null when the token or rule is not valid. */
export async function updateRule(store: Store, id: string, token: string, patch: RulePatch, now = Date.now()): Promise<RuleView | null> {
  if (!checkToken(id, "unsub", token)) return null;
  const next = await patchSubscription(store, id, patch, now);
  return next ? viewOf(next) : null;
}

export async function confirm(store: Store, id: string, token: string): Promise<boolean> {
  if (!checkToken(id, "confirm", token)) return false;
  if (!(await getSubscription(store, id))) return false;
  await patchSubscription(store, id, { confirmed: true });
  return true;
}

export async function unsubscribe(store: Store, id: string, token: string): Promise<boolean> {
  if (!checkToken(id, "unsub", token)) return false;
  await deleteSubscription(store, id);
  return true;
}

/** Telegram `/start <id>_<token>`: bind the chat to the subscription. */
export async function bindTelegram(store: Store, startArg: string, chatId: number | string): Promise<boolean> {
  const m = /^([0-9a-z]{9}[0-9a-f]{12})_([A-Za-z0-9_-]{32})$/.exec(startArg.trim());
  if (!m || !checkToken(m[1], "telegram", m[2])) return false;
  const sub = await getSubscription(store, m[1]);
  if (!sub || sub.channel !== "telegram") return false;
  await patchSubscription(store, m[1], { target: String(chatId), confirmed: true });
  return true;
}

