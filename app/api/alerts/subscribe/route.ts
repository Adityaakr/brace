import { instrument } from "@/lib/stats/counters";
import { sendersFromEnv } from "@/lib/alerts/channels";
import { AlertInputError, parseSubscribe, subscribe } from "@/lib/alerts/service";
import { allow, siteUrl } from "@/lib/alerts/site";
import { getStore } from "@/lib/receipts/store";

const NO_STORE = { "cache-control": "private, no-store" };

/**
 * POST /api/alerts/subscribe
 * { channel: "webpush"|"email"|"telegram", wallet, push?|email?, leads?: [60,15], minOdds?: 0.02, basis?: "window"|"hold", events?: [id], kinds?: [] }
 * Stores only what the channel needs. Email and Telegram need a confirmation step.
 */
async function handlePOST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!allow(`sub:${ip}`)) return Response.json({ error: "Too many requests. Try again in a few minutes." }, { status: 429, headers: NO_STORE });
  try {
    const text = await req.text();
    if (text.length > 4096) throw new AlertInputError("body too large");
    const input = parseSubscribe(JSON.parse(text || "{}"));
    const res = await subscribe(input, { store: getStore(), senders: sendersFromEnv(), baseUrl: siteUrl() });
    return Response.json(res, { status: 201, headers: NO_STORE });
  } catch (err) {
    if (err instanceof AlertInputError || err instanceof SyntaxError)
      return Response.json({ error: err.message }, { status: 400, headers: NO_STORE });
    console.error("[alerts] subscribe", err);
    return Response.json({ error: "Could not save the alert. Try again." }, { status: 500, headers: NO_STORE });
  }
}

export const POST = instrument("alerts/subscribe", handlePOST);
