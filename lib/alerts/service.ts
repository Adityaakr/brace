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
import type { Channel, PushTarget, Subscription } from "./types";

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
}

export function parseSubscribe(raw: unknown, env: Record<string, string | undefined> = process.env): SubscribeInput {
  const o = (raw ?? {}) as Record<string, unknown>;
  const avail = channelsAvailable(env);
  const channel = o.channel as Channel;
  if (channel !== "webpush" && channel !== "email" && channel !== "telegram") throw new AlertInputError("channel must be webpush, email or telegram");
  if (!avail[channel]) throw new AlertInputError(`${channel === "webpush" ? "Browser" : channel === "email" ? "Email" : "Telegram"} alerts are not set up on this deployment yet.`);
  if (typeof o.wallet !== "string" || !BASE58.test(o.wallet)) throw new AlertInputError("wallet must be a Solana address");
  const leads = o.leads === undefined ? [60] : o.leads;
  if (!Array.isArray(leads) || !leads.length || leads.some((l) => !(LEADS as readonly number[]).includes(l as number)))
    throw new AlertInputError(`leads must be a subset of ${LEADS.join(", ")} minutes`);
  const minOdds = o.minOdds === undefined ? 0.02 : o.minOdds;
  if (typeof minOdds !== "number" || !(minOdds >= 0 && minOdds <= 1)) throw new AlertInputError("minOdds must be between 0 and 1");
  const kinds = o.kinds === undefined ? [] : o.kinds;
  if (!Array.isArray(kinds) || kinds.some((k) => !KINDS.includes(k as EventKind))) throw new AlertInputError("kinds has an unknown event kind");
  const out: SubscribeInput = { channel, wallet: o.wallet, leads: leads as number[], minOdds, kinds: kinds as EventKind[] };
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
    return { id, confirmed: false, next: { kind: "check-email" }, unsubscribeUrl };
  }
  if (input.channel === "telegram") {
    const bot = env.TELEGRAM_BOT_USERNAME ?? "";
    return { id, confirmed: false, next: { kind: "open-telegram", url: `https://t.me/${bot}?start=${id}_${tokenFor(id, "telegram")}` }, unsubscribeUrl };
  }
  return { id, confirmed: true, next: { kind: "none" }, unsubscribeUrl };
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

