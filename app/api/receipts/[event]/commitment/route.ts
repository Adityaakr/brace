import { instrument } from "@/lib/stats/counters";
import type { Commitment } from "@/lib/receipts/commit";
import { getStore, KEYS } from "@/lib/receipts/store";
import { readOnChain } from "@/lib/receipts/verify";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc } from "@/lib/trade/server/rpc";

const SLUG = /^[a-z0-9][a-z0-9-]{2,80}$/;

/**
 * GET /api/receipts/<event>/commitment[?chain=1]
 * The Solana commitment of an event's frozen quotes, and with `chain=1` what
 * Solana itself says about the transaction (memo, block time, fee payer).
 * Public: everything here is already on-chain.
 */
async function handleGET(req: Request, ctx: RouteContext<"/api/receipts/[event]/commitment">) {
  const { event } = await ctx.params;
  if (!SLUG.test(event)) return Response.json({ error: "Unknown event." }, { status: 404 });
  let c: Commitment | null;
  try {
    c = await getStore().getJSON<Commitment>(KEYS.commitment(event));
  } catch {
    return Response.json({ error: "Brace storage is not configured here." }, { status: 503 });
  }
  if (!c) return Response.json({ commitment: null }, { headers: { "cache-control": "public, s-maxage=30" } });
  const chain = new URL(req.url).searchParams.get("chain") === "1" ? await readOnChain(createRpc(readTradeConfig().rpcUrl), c.signature) : undefined;
  return Response.json(
    { commitment: c, payloadUrl: `/api/receipts/${event}/committed?sha=${c.sha256}`, chain },
    { headers: { "cache-control": c.state === "confirmed" && chain?.found ? "public, s-maxage=300" : "public, s-maxage=15" } },
  );
}

export const GET = instrument("receipts/[event]/commitment", handleGET);
