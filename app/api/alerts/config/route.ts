import { instrument } from "@/lib/stats/counters";
import { connection } from "next/server";
import { channelsAvailable } from "@/lib/alerts/channels";
import { LEADS } from "@/lib/alerts/dispatch";

/** GET /api/alerts/config: which channels this deployment can deliver, and the VAPID public key. */
async function handleGET() {
  await connection();
  return Response.json(
    { channels: channelsAvailable(), vapidPublicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null, leads: LEADS },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}

export const GET = instrument("alerts/config", handleGET);
