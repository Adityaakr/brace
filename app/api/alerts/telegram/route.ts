import { instrument } from "@/lib/stats/counters";
import { timingSafeEqual } from "node:crypto";
import { bindTelegram } from "@/lib/alerts/service";
import { bindReminderTelegram } from "@/lib/restore/service";
import { getStore } from "@/lib/receipts/store";

/**
 * Telegram bot webhook (setWebhook with secret_token = TELEGRAM_WEBHOOK_SECRET).
 * Handles `/start <id>_<token>` from the deep link the subscribe call returned:
 * binds that chat to the subscription. Stores only the chat id.
 */
async function handlePOST(req: Request) {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
  const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (want.length < 16 || want.length !== got.length || !timingSafeEqual(Buffer.from(want), Buffer.from(got)))
    return new Response("unauthorized", { status: 401 });
  const update = (await req.json().catch(() => null)) as { message?: { text?: string; chat?: { id?: number } } } | null;
  const text = update?.message?.text ?? "";
  const chat = update?.message?.chat?.id;
  if (!chat || !text.startsWith("/start")) return Response.json({ ok: true });
  const arg = text.slice(6).trim();
  // "r<id>_<token>" binds one Timeout restore reminder; "<id>_<token>" an alert rule.
  const restore = arg.startsWith("r");
  const ok = restore ? await bindReminderTelegram(getStore(), arg, chat) : await bindTelegram(getStore(), arg, chat);
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (token) {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chat,
        text: ok
          ? restore
            ? "You're set. When the window closes, Brace will message you here with a one-tap restore for the size Timeout cut."
            : "You're set. Brace will message you before each release when your positions cross your liq-odds line."
          : "That link has expired. Open Brace and set it up again.",
      }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
  return Response.json({ ok: true });
}

export const POST = instrument("alerts/telegram", handlePOST);
