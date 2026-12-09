import { instrument } from "@/lib/stats/counters";
import type { NextRequest } from "next/server";
import { readJson, whoFrom } from "@/lib/markets/http-route";
import { BadRequest } from "@/lib/markets/validate";
import { world } from "@/lib/world/client";
import { worldCover } from "@/lib/world/cover";
import { LandError, orderMessageHash, orderToken } from "@/lib/world/land";
import { issueTradeTag } from "@/lib/stats/trades";
import { NO_STORE, parseCoverRequest, worldErrorResponse } from "@/lib/world/route";

/**
 * POST /api/world/order  body: the quote request plus { wallet, accepted: { marketTicker, payUsd, getUsd } }
 * Re-quotes on the server with the user's wallet, re-checks the region gate,
 * refuses if the market is not the one the trader saw, or if World now pays
 * out less or costs more than the trader accepted (past the slippage), and
 * returns the unsigned transaction for the wallet with a token that binds it
 * to this wallet for /api/world/submit.
 */
async function handlePOST(req: NextRequest) {
  try {
    const raw = (await readJson(req, 4_096)) as Record<string, unknown>;
    const body = parseCoverRequest(raw, { wallet: true });
    const wallet = body.wallet;
    if (!wallet) throw new BadRequest("wallet is required");
    const acc = (raw.accepted ?? {}) as Record<string, unknown>;
    const acceptedGet = Number(acc.getUsd);
    const acceptedPay = Number(acc.payUsd);
    if (!Number.isFinite(acceptedGet) || acceptedGet <= 0) throw new BadRequest("accepted.getUsd is required");
    if (!Number.isFinite(acceptedPay) || acceptedPay <= 0) throw new BadRequest("accepted.payUsd is required");
    const res = await worldCover(body, whoFrom(req), world());
    if (res.state !== "ok") return Response.json(res, { status: res.state === "restricted" ? 403 : 409, headers: NO_STORE });
    if (!res.executable) return Response.json({ ...res, transaction: null, error: res.blockedReason, code: "blocked" }, { status: 403, headers: NO_STORE });
    const slip = (body.slippageBps ?? 100) / 10_000;
    const sameMarket = typeof acc.marketTicker !== "string" || acc.marketTicker === res.marketTicker;
    // Both sides of the deal: the payout must not shrink and the cost must not grow past the slippage.
    if (!sameMarket || res.getUsd < acceptedGet * (1 - slip) - 0.01 || res.payUsd > acceptedPay * (1 + slip) + 0.01) {
      return Response.json(
        {
          ...res,
          transaction: null,
          error: sameMarket
            ? `World's price moved: it is now $${res.payUsd.toFixed(2)} for $${res.getUsd.toFixed(2)}, not $${acceptedPay.toFixed(2)} for $${acceptedGet.toFixed(2)}. Check the new quote.`
            : "World's market for this cover changed since your quote. Check the new quote.",
          code: "moved",
        },
        { status: 409, headers: NO_STORE },
      );
    }
    if (!res.transaction) return Response.json({ ...res, error: "World returned no transaction to sign.", code: "venue" }, { status: 502, headers: NO_STORE });
    let token: string;
    try {
      token = orderToken(res.transaction, wallet);
    } catch (e) {
      if (!(e instanceof LandError)) throw e;
      return Response.json({ ...res, transaction: null, error: "World returned a transaction Brace could not read. Nothing was signed.", code: "venue" }, { status: 502, headers: NO_STORE });
    }
    // Brace's trade log (lib/stats/trades.ts): what this buy is, bound to World's order message.
    const record = issueTradeTag(wallet, orderMessageHash(res.transaction), {
      venue: "world",
      kind: "world-buy",
      market: res.marketTicker,
      side: res.side,
      size: res.contracts,
      price: res.price,
      notional: res.payUsd,
      orderType: "market",
      play: res.kind === "hedge" || res.kind === "floor" ? res.kind : null,
    });
    return Response.json({ ...res, token, record }, { headers: NO_STORE });
  } catch (err) {
    return worldErrorResponse(err);
  }
}

export const POST = instrument("world/order", handlePOST);
