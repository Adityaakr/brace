import { insertEvents, parseBeacon } from "@/lib/stats/events";
import { afterResponse } from "@/lib/stats/relay";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";

const limit = rateLimiter(60, 60_000);
const MAX_BYTES = 16_384;
const SELF = ["bracemarkets.com", "brace-beta.vercel.app", "localhost", "127.0.0.1"];

/**
 * POST /api/t: first-party product events from Brace's own pages, batched
 * (lib/stats/client.ts → lib/stats/events.ts). Answers 204 at once and
 * writes after the response; never stores an IP or the user agent.
 */
export async function POST(request: Request) {
  if (!limit(clientKey(request.headers))) return new Response(null, { status: 429 });
  const text = await request.text().catch(() => "");
  if (!text || text.length > MAX_BYTES) return new Response(null, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "expected JSON" }, { status: 400 });
  }
  const host = (request.headers.get("host") ?? "").split(":")[0]!.toLowerCase();
  const rows = parseBeacon(body, {
    userAgent: request.headers.get("user-agent"),
    country: request.headers.get("x-vercel-ip-country"),
    selfHosts: new Set([...SELF, host.replace(/^www\./, "")]),
    now: Date.now(),
  });
  if (typeof rows === "string") return Response.json({ error: rows }, { status: 400 });
  if (rows.length) afterResponse(() => insertEvents(rows));
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
