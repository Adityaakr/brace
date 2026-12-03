import { sendersFromEnv } from "@/lib/alerts/channels";
import { dispatch } from "@/lib/alerts/dispatch";
import { walletRisk } from "@/lib/alerts/risk";
import { siteUrl } from "@/lib/alerts/site";
import { MACRO_EVENTS } from "@/lib/events";
import { authorized, isLocalDev } from "@/lib/receipts/auth";
import { getStore } from "@/lib/receipts/store";

/**
 * Pre-event alert run (Vercel Cron, see vercel.json). Idempotent: each
 * (event, lead) is alerted once however often this fires.
 */
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!authorized(request.headers.get("authorization"), [process.env.CRON_SECRET], isLocalDev())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const report = await dispatch({
      store: getStore(),
      events: MACRO_EVENTS,
      risk: walletRisk,
      senders: sendersFromEnv(),
      baseUrl: siteUrl(),
    });
    console.log("[alerts] dispatch", JSON.stringify(report));
    return Response.json({ ok: true, report });
  } catch (err) {
    console.error("[alerts] dispatch failed", err);
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
