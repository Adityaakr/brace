import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { BadRequest } from "@/lib/markets/validate";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc, type RpcClient } from "@/lib/trade/server/rpc";
import { confirmOnce } from "@/lib/world/land";
import { NO_STORE, parseSignature, worldErrorResponse } from "@/lib/world/route";

let rpc: RpcClient | null = null;

/**
 * GET /api/world/confirm?sig=<signature>&lvbh=<lastValidBlockHeight>
 * One status check on Brace's RPC (Lander only sends): pending, confirmed,
 * failed (with the reason in words) or expired. The ticket polls it each
 * second until it settles.
 */
async function handleGET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams;
    const sig = parseSignature(q.get("sig"));
    const lv = q.get("lvbh");
    const lvbh = lv === null || lv === "" ? null : Number(lv);
    if (lvbh !== null && (!Number.isInteger(lvbh) || lvbh < 0)) throw new BadRequest("lvbh must be a block height");
    rpc ??= createRpc(readTradeConfig().rpcUrl);
    const r = await confirmOnce(rpc, sig, lvbh);
    return Response.json({ signature: sig, ...r, explorer: `https://solscan.io/tx/${sig}` }, { headers: NO_STORE });
  } catch (err) {
    return worldErrorResponse(err);
  }
}

export const GET = instrument("world/confirm", handleGET);
