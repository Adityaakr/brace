import { timingSafeEqual } from "node:crypto";
import { bindTelegram } from "@/lib/alerts/service";
import { getStore } from "@/lib/receipts/store";

/**
 * Telegram bot webhook (setWebhook with secret_token = TELEGRAM_WEBHOOK_SECRET).
 * Handles `/start <id>_<token>` from the deep link the subscribe call returned:
 * binds that chat to the subscription. Stores only the chat id.
 */
export async function POST(req: Request) {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
  const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (want.length < 16 || want.length !== got.length || !timingSafeEqual(Buffer.from(want), Buffer.from(got)))
    return new Response("unauthorized", { status: 401 });
  const update = (await req.json().catch(() => null)) as { message?: { text?: string; chat?: { id?: number } } } | null;
  const text = update?.message?.text ?? "";
  const chat = update?.message?.chat?.id;
  if (!chat || !text.startsWith("/start")) return Response.json({ ok: true });
  const ok = await bindTelegram(getStore(), text.slice(6), chat);
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (token) {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chat,
        text: ok
          ? "You're set. Brace will message you before each macro release when your positions carry liq odds."
          : "That link has expired. Open Brace and set up Telegram alerts again.",
      }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
  return Response.json({ ok: true });
}
