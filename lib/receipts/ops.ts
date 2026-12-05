/**
 * Ops alerts for the receipts loop: a late snapshot, commitment or receipt
 * reaches a person. Every configured channel gets the alert:
 *
 *   BRACE_OPS_TELEGRAM_CHAT_ID  with the app's TELEGRAM_BOT_TOKEN
 *   BRACE_OPS_WEBHOOK_URL       a Slack or Discord incoming webhook (JSON {text, content})
 *   BRACE_OPS_EMAIL             with the app's RESEND_API_KEY and ALERTS_FROM_EMAIL
 *
 * One alert per (event, step) per 6 hours, remembered in the store, so a
 * watch that runs every few minutes does not page every few minutes.
 */
import type { Store } from "./store";

export interface OpsMessage {
  key: string;
  title: string;
  body: string;
  url?: string;
}

export type OpsChannel = "telegram" | "webhook" | "email";

export function opsChannels(env: Record<string, string | undefined> = process.env): OpsChannel[] {
  const c: OpsChannel[] = [];
  if (env.TELEGRAM_BOT_TOKEN && env.BRACE_OPS_TELEGRAM_CHAT_ID) c.push("telegram");
  if (env.BRACE_OPS_WEBHOOK_URL?.startsWith("https://")) c.push("webhook");
  if (env.RESEND_API_KEY && env.ALERTS_FROM_EMAIL && env.BRACE_OPS_EMAIL) c.push("email");
  return c;
}

const DEDUPE_MS = 6 * 3600_000;
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const dedupeKey = (k: string) => `ops/alerts/${k.replace(/[^a-z0-9/_.-]/gi, "-")}.json`;

export interface OpsResult {
  key: string;
  sent: OpsChannel[];
  failed: OpsChannel[];
  deduped: boolean;
}

export async function sendOpsAlert(
  msg: OpsMessage,
  deps: { store: Store; now: number; env?: Record<string, string | undefined>; fetch?: typeof fetch; dedupeMs?: number },
): Promise<OpsResult> {
  const env = deps.env ?? process.env;
  const f = deps.fetch ?? fetch;
  const k = dedupeKey(msg.key);
  const last = await deps.store.getJSON<{ at: number }>(k).catch(() => null);
  if (last && deps.now - last.at < (deps.dedupeMs ?? DEDUPE_MS)) return { key: msg.key, sent: [], failed: [], deduped: true };
  const text = `${msg.title}\n${msg.body}${msg.url ? `\n${msg.url}` : ""}`;
  const sent: OpsChannel[] = [];
  const failed: OpsChannel[] = [];
  const attempt = async (ch: OpsChannel, run: () => Promise<Response>) => {
    try {
      const r = await run();
      (r.ok ? sent : failed).push(ch);
    } catch {
      failed.push(ch);
    }
  };
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    f(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  await Promise.all(
    opsChannels(env).map((ch) =>
      ch === "telegram"
        ? attempt(ch, () =>
            post(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
              chat_id: env.BRACE_OPS_TELEGRAM_CHAT_ID,
              text: `<b>${esc(msg.title)}</b>\n${esc(msg.body)}${msg.url ? `\n${esc(msg.url)}` : ""}`,
              parse_mode: "HTML",
              disable_web_page_preview: true,
            }),
          )
        : ch === "webhook"
          ? attempt(ch, () => post(env.BRACE_OPS_WEBHOOK_URL!, { text, content: text.slice(0, 1900) }))
          : attempt(ch, () =>
              post(
                "https://api.resend.com/emails",
                { from: env.ALERTS_FROM_EMAIL, to: [env.BRACE_OPS_EMAIL], subject: msg.title, text },
                { authorization: `Bearer ${env.RESEND_API_KEY}` },
              ),
            ),
    ),
  );
  // Remember only alerts that reached someone; an undelivered one retries next run.
  if (sent.length) await deps.store.putJSON(k, { at: deps.now, title: msg.title, sent }).catch(() => undefined);
  return { key: msg.key, sent, failed, deduped: false };
}
