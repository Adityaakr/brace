/**
 * Failure alerts to the Brace operator: a receipt step that failed for good,
 * restore links that could not be delivered, an alert run that crashed.
 *
 * Channels, each optional and read from env (any subset works):
 *   BRACE_OPS_TELEGRAM_CHAT_ID  a chat the Brace bot can message (uses TELEGRAM_BOT_TOKEN)
 *   BRACE_OPS_EMAIL             an address (uses RESEND_API_KEY and ALERTS_FROM_EMAIL)
 *   BRACE_OPS_WEBHOOK_URL       a Slack- or Discord-compatible incoming webhook ({ text, content })
 * With none set, the alert goes to the function log only.
 *
 * Each alert has a key; the same key is sent at most once per `quietMs`
 * (default 6 h), so a job failing every minute pages once, not 360 times.
 */
import type { Store } from "@/lib/receipts/store";

export interface OpsAlert {
  /** Dedupe key, e.g. "receipt:fed-2026-12-09:snapshot". */
  key: string;
  title: string;
  body: string;
  /** Where to look: an admin route, a page. */
  url?: string;
}

export interface OpsResult {
  sent: string[];
  skipped: "duplicate" | "unconfigured" | null;
}

type Env = Record<string, string | undefined>;

export function opsConfigured(env: Env = process.env): string[] {
  const out: string[] = [];
  if (env.BRACE_OPS_TELEGRAM_CHAT_ID && env.TELEGRAM_BOT_TOKEN) out.push("telegram");
  if (env.BRACE_OPS_EMAIL && env.RESEND_API_KEY && env.ALERTS_FROM_EMAIL) out.push("email");
  if (env.BRACE_OPS_WEBHOOK_URL) out.push("webhook");
  return out;
}

const keyPath = (key: string) => `ops/sent/${key.replace(/[^a-z0-9._-]+/gi, "-").slice(0, 120)}.json`;

export async function notifyOps(
  alert: OpsAlert,
  deps: { store?: Store; env?: Env; fetchImpl?: typeof fetch; now?: number; quietMs?: number } = {},
): Promise<OpsResult> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now();
  console.error(`[ops] ${alert.title}: ${alert.body}${alert.url ? ` (${alert.url})` : ""}`);
  const channels = opsConfigured(env);
  if (!channels.length) return { sent: [], skipped: "unconfigured" };
  if (deps.store) {
    const last = await deps.store.getJSON<{ at: number }>(keyPath(alert.key)).catch(() => null);
    if (last && now - last.at < (deps.quietMs ?? 6 * 3600_000)) return { sent: [], skipped: "duplicate" };
  }
  const text = `${alert.title}\n${alert.body}${alert.url ? `\n${alert.url}` : ""}`;
  const sent: string[] = [];
  const tries: Promise<void>[] = [];
  const post = (name: string, url: string, init: RequestInit) =>
    tries.push(
      fetchImpl(url, { ...init, signal: AbortSignal.timeout(8000) })
        .then((r) => {
          if (r.ok) sent.push(name);
        })
        .catch(() => {}),
    );
  if (channels.includes("telegram"))
    post("telegram", `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: env.BRACE_OPS_TELEGRAM_CHAT_ID, text: `⚠️ ${text}`, disable_web_page_preview: true }),
    });
  if (channels.includes("email"))
    post("email", "https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.ALERTS_FROM_EMAIL, to: [env.BRACE_OPS_EMAIL], subject: `[Brace ops] ${alert.title}`, text }),
    });
  if (channels.includes("webhook"))
    post("webhook", env.BRACE_OPS_WEBHOOK_URL!, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, content: text }),
    });
  await Promise.all(tries);
  if (sent.length && deps.store) await deps.store.putJSON(keyPath(alert.key), { at: now, sent }).catch(() => {});
  return { sent, skipped: null };
}
