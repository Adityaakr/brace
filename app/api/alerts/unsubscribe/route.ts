import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { unsubscribe } from "@/lib/alerts/service";
import { siteUrl } from "@/lib/alerts/site";
import { getStore } from "@/lib/receipts/store";

/** GET (link) or POST (RFC 8058 one-click) /api/alerts/unsubscribe?id=&t= */
async function handle(req: NextRequest, redirect: boolean) {
  const q = req.nextUrl.searchParams;
  const ok = await unsubscribe(getStore(), q.get("id") ?? "", q.get("t") ?? "");
  if (redirect) return Response.redirect(`${siteUrl()}/?alerts=${ok ? "stopped" : "invalid"}`, 303);
  return Response.json({ ok }, { status: ok ? 200 : 400 });
}

export const GET = instrument("alerts/unsubscribe", (req: NextRequest) => handle(req, true));
export const POST = instrument("alerts/unsubscribe", (req: NextRequest) => handle(req, false));
