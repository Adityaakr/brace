import { sendersFromEnv } from "@/lib/alerts/channels";
import { dispatch } from "@/lib/alerts/dispatch";
import { alertEvents } from "@/lib/alerts/events";
import { walletRisk } from "@/lib/alerts/risk";
import { siteUrl } from "@/lib/alerts/site";
import { authorized, isLocalDev } from "@/lib/receipts/auth";
import { getStore } from "@/lib/receipts/store";

/**
 * Pre-event alert run (Vercel Cron, see vercel.json). Idempotent: each
 * (event, lead) is alerted once however often this fires. Covers the macro
 * slate, every high-impact calendar release, and the medium-impact releases a
 * rule names ("Alert me before it").
 */
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!authorized(request.headers.get("authorization"), [process.env.CRON_SECRET], isLocalDev())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const now = Date.now();
    const { events, broad } = alertEvents(now);
    const report = await dispatch({ store: getStore(), events, broad, risk: walletRisk, senders: sendersFromEnv(), baseUrl: siteUrl(), now });
    console.log("[alerts] dispatch", JSON.stringify(report));
    return Response.json({ ok: true, report });
  } catch (err) {
    console.error("[alerts] dispatch failed", err);
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
