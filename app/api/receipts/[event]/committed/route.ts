import { instrument } from "@/lib/stats/counters";
import { canonicalJson, type Commitment, payloadKey } from "@/lib/receipts/commit";
import { getStore, KEYS } from "@/lib/receipts/store";

const SLUG = /^[a-z0-9][a-z0-9-]{2,80}$/;
const SHA = /^[0-9a-f]{64}$/;

/**
 * GET /api/receipts/<event>/committed[?sha=<hex>]
 * The exact bytes Brace hashed and committed on Solana: canonical JSON of the
 * frozen quotes. `shasum -a 256` of this body equals the hash in the memo.
 * Without `sha`, the event's latest commitment.
 */
async function handleGET(req: Request, ctx: RouteContext<"/api/receipts/[event]/committed">) {
  const { event } = await ctx.params;
  if (!SLUG.test(event)) return Response.json({ error: "Unknown event." }, { status: 404 });
  const wanted = new URL(req.url).searchParams.get("sha");
  if (wanted !== null && !SHA.test(wanted)) return Response.json({ error: "sha must be 64 hex characters." }, { status: 400 });
  try {
    const store = getStore();
    let sha = wanted;
    if (!sha) {
      const c = await store.getJSON<Commitment>(KEYS.commitment(event));
      if (!c) return Response.json({ error: "No commitment for this event yet." }, { status: 404 });
      sha = c.sha256;
    }
    const payload = await store.getJSON<unknown>(payloadKey(event, sha));
    if (!payload) return Response.json({ error: "No committed quotes with that hash." }, { status: 404 });
    // Content-addressed: the same sha always serves the same bytes.
    return new Response(canonicalJson(payload), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `inline; filename="${event}-${sha.slice(0, 12)}.json"`,
        "cache-control": wanted ? "public, max-age=31536000, immutable" : "public, s-maxage=30",
      },
    });
  } catch {
    return Response.json({ error: "Brace storage is not configured here." }, { status: 503 });
  }
}

export const GET = instrument("receipts/[event]/committed", handleGET);
