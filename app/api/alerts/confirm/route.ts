import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { confirm } from "@/lib/alerts/service";
import { siteUrl } from "@/lib/alerts/site";
import { getStore } from "@/lib/receipts/store";

/** GET /api/alerts/confirm?id=&t= : the link in the confirmation email. */
async function handleGET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const ok = await confirm(getStore(), q.get("id") ?? "", q.get("t") ?? "");
  return Response.redirect(`${siteUrl()}/?alerts=${ok ? "confirmed" : "invalid"}`, 303);
}

export const GET = instrument("alerts/confirm", handleGET);
