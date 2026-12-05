/**
 * Delivery channels. Each sender takes a whole batch so it can use the
 * cheapest provider call shape:
 *  - email: Resend's batch endpoint, 100 messages per HTTP call
 *  - web push: one encrypted POST per browser endpoint (the protocol has no batch), 16 in flight
 *  - Telegram: Bot API sendMessage, 10 in flight (well under its 30 msg/s limit)
 * A sender reports which subscriptions are permanently gone (push 404/410,
 * Telegram 403 "bot was blocked") so the dispatcher can tombstone them.
 */
import type { AlertMessage, PushTarget } from "./types";

export interface SendResult {
  sent: string[];
  failed: string[];
  /** Subscriptions whose endpoint no longer exists. */
  gone: string[];
  providerCalls: number;
}

export interface Senders {
  email?(msgs: (AlertMessage & { to: string; unsubscribeUrl: string })[]): Promise<SendResult>;
  webpush?(msgs: (AlertMessage & { to: PushTarget })[]): Promise<SendResult>;
  telegram?(msgs: (AlertMessage & { to: string })[]): Promise<SendResult>;
}

const empty = (): SendResult => ({ sent: [], failed: [], gone: [], providerCalls: 0 });

async function pool<T>(items: T[], limit: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The site's own origin, read from the message link, so the logo loads from the same deployment that sent it. */
function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function emailHtml(m: AlertMessage, unsubscribeUrl: string): string {
  const rows = m.lines
    .map(
      (l) =>
        `<tr><td style="padding:6px 12px 6px 0">${esc(l.symbol)} ${l.side} ${l.leverage.toFixed(0)}x</td><td style="padding:6px 0;text-align:right;font-family:monospace"><b>${(l.withEvent * 100).toFixed(1)}%</b> <span style="color:#888">vs ${(l.quiet * 100).toFixed(2)}% quiet</span></td></tr>`,
    )
    .join("");
  const origin = originOf(m.url);
  // PNG, not SVG: most mail clients drop SVG images. Hidden from screen readers; the name follows it in text.
  const logo = origin ? `<img src="${esc(origin)}/brand/icon-192.png" width="20" height="20" alt="" style="vertical-align:-5px;border-radius:5px;margin-right:8px">` : "";
  const w = WORDING[m.kind ?? "alert"];
  return `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;color:#111">
<p style="font-size:13px;color:#666;margin:0 0 8px">${logo}Brace Markets · ${w.eyebrow}</p>
<h1 style="font-size:20px;margin:0 0 12px">${esc(m.title)}</h1>
<p style="margin:0 0 12px">${esc(m.body)}</p>
<table style="border-collapse:collapse;width:100%;font-size:14px">${rows}</table>
<p style="margin:20px 0"><a href="${esc(m.url)}" style="background:#40f1f0;color:#0e0e0e;padding:10px 18px;border-radius:62px;text-decoration:none;font-weight:600">${w.cta}</a></p>
<p style="font-size:12px;color:#888">${w.foot}<br><a href="${esc(unsubscribeUrl)}" style="color:#888">${w.stop}</a></p></div>`;
}

/** Per-kind wording around the message: the eyebrow, the button, the footer and the stop link. */
export const WORDING: Record<NonNullable<AlertMessage["kind"]>, { eyebrow: string; cta: string; foot: string; stop: string }> = {
  alert: {
    eyebrow: "pre-event alert",
    cta: "Open your ticket",
    foot: "Modeled liq odds: the chance price touches your liquidation level in the 90-minute window around the release. Not advice.",
    stop: "Stop these alerts",
  },
  restore: {
    eyebrow: "Timeout restore",
    cta: "Open your restore ticket",
    foot: "Brace never sends a transaction for you: the restore is an order you review and sign. Skip it and your position stays at its lower size.",
    stop: "Cancel this reminder",
  },
  ops: { eyebrow: "operations", cta: "Open", foot: "Sent to the Brace operator.", stop: "Stop" },
};

/** Resend (resend.com) REST, no SDK: POST /emails/batch with up to 100 emails. */
export function resendSender(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): NonNullable<Senders["email"]> {
  return async (msgs) => {
    const r = empty();
    for (let i = 0; i < msgs.length; i += 100) {
      const chunk = msgs.slice(i, i + 100);
      r.providerCalls++;
      try {
        const res = await fetchImpl("https://api.resend.com/emails/batch", {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify(
            chunk.map((m) => ({
              from,
              to: [m.to],
              subject: m.title,
              html: emailHtml(m, m.unsubscribeUrl),
              text: `${m.title}\n\n${m.body}\n\n${m.url}\n\nStop these alerts: ${m.unsubscribeUrl}`,
              headers: { "List-Unsubscribe": `<${m.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
            })),
          ),
          signal: AbortSignal.timeout(10_000),
        });
        (res.ok ? r.sent : r.failed).push(...chunk.map((m) => m.subId));
      } catch {
        r.failed.push(...chunk.map((m) => m.subId));
      }
    }
    return r;
  };
}

/** Web Push with VAPID via the `web-push` library (loaded lazily, server only). */
export function webPushSender(vapid: { publicKey: string; privateKey: string; subject: string }): NonNullable<Senders["webpush"]> {
  return async (msgs) => {
    const r = empty();
    const wp = (await import("web-push")).default;
    await pool(msgs, 16, async (m) => {
      r.providerCalls++;
      try {
        await wp.sendNotification(
          m.to,
          JSON.stringify({ title: m.title, body: m.body, url: m.url, tag: m.kind === "restore" ? `restore-${m.subId}` : `${m.eventId}` }),
          { vapidDetails: vapid, TTL: 3600, urgency: "high", timeout: 10_000 },
        );
        r.sent.push(m.subId);
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) r.gone.push(m.subId);
        else r.failed.push(m.subId);
      }
    });
    return r;
  };
}

/** Telegram Bot API sendMessage. */
export function telegramSender(botToken: string, fetchImpl: typeof fetch = fetch): NonNullable<Senders["telegram"]> {
  return async (msgs) => {
    const r = empty();
    await pool(msgs, 10, async (m) => {
      r.providerCalls++;
      try {
        const res = await fetchImpl(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chat_id: m.to,
            text: `<b>${esc(m.title)}</b>\n${esc(m.body)}`,
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: WORDING[m.kind ?? "alert"].cta, url: m.url }]] },
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) r.sent.push(m.subId);
        else if (res.status === 403) r.gone.push(m.subId);
        else r.failed.push(m.subId);
      } catch {
        r.failed.push(m.subId);
      }
    });
    return r;
  };
}

/** Senders configured from env; channels without credentials are absent. */
export function sendersFromEnv(env: Record<string, string | undefined> = process.env): Senders {
  const s: Senders = {};
  if (env.RESEND_API_KEY && env.ALERTS_FROM_EMAIL) s.email = resendSender(env.RESEND_API_KEY, env.ALERTS_FROM_EMAIL);
  if (env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY)
    s.webpush = webPushSender({
      publicKey: env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT ?? "mailto:alerts@brace.invalid",
    });
  if (env.TELEGRAM_BOT_TOKEN) s.telegram = telegramSender(env.TELEGRAM_BOT_TOKEN);
  return s;
}

export function channelsAvailable(env: Record<string, string | undefined> = process.env) {
  return {
    webpush: Boolean(env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
    email: Boolean(env.RESEND_API_KEY && env.ALERTS_FROM_EMAIL),
    telegram: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_BOT_USERNAME),
  };
}
