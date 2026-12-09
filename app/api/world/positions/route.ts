import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { world } from "@/lib/world/client";
import { NO_STORE, parseWallet, worldErrorResponse } from "@/lib/world/route";

/**
 * GET /api/world/positions?wallet=<address>: the wallet's World outcome
 * positions (size, entry, mark, P&L), shown next to its Phoenix perps.
 * Wallet holdings are public on Solana; nothing is stored.
 */
async function handleGET(req: NextRequest) {
  try {
    const wallet = parseWallet(req.nextUrl.searchParams.get("wallet"));
    const positions = await world().positions(wallet);
    return Response.json({ wallet, positions, at: Date.now() }, { headers: NO_STORE });
  } catch (err) {
    return worldErrorResponse(err);
  }
}

export const GET = instrument("world/positions", handleGET);
