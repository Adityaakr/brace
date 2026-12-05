/**
 * Brace's Solana Action: "your liq odds through the next release", as a
 * Blink a wallet renders (Solflare, Phantom, Backpack, dial.to).
 *
 *   GET  /api/actions/odds                 the intro card: one "Check my liq odds" button
 *   GET  /api/actions/odds?wallet=<addr>   that wallet's card (also /api/actions/odds/w/<addr>)
 *   POST ?do=check     { account }         the signer's card, inline (a `post` action)
 *   POST ?do=reduce&key=SOL-0&lev=5        an unsigned, simulated, reduce-only Phoenix
 *                                          order cutting the signer's position to 5x
 *
 * The hedge is a link to Brace's ticket, not a transaction: World's Lander
 * co-signs after the trader, and a Blink wallet sends what it signs.
 * Brace never signs or sends anything here; every order is the signer's own.
 */
import { parseAddress } from "@/lib/phoenix/address";
import { getAccount } from "@/lib/phoenix";
import { findPosition } from "@/lib/trade/seed";
import { buildTransaction, TradeError } from "@/lib/trade/server/build";
import { readTradeConfig } from "@/lib/trade/config";
import { reducingOrderSide } from "@/lib/trade/types";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { ACTION_HEADERS, cutDoneAction, introAction, phoenixLine, walletAction, type ActionCard } from "../../../_lib/blink";
import { shortAddr } from "../../../_lib/format";
import { riskContext, walletOdds } from "../../../_lib/walletOdds";

const getLimit = rateLimiter(60, 60_000);
/** The fresh account read gets this long; Phoenix's own retries (3 × 8 s) would outlast the 30 s function. */
export const FRESH_READ_MS = 9_000;
const postLimit = rateLimiter(20, 60_000);

export function actionJson(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...ACTION_HEADERS, ...extra } });
}
const fail = (status: number, message: string) => actionJson({ message }, status, { "cache-control": "no-store" });

export function preflight(): Response {
  return new Response(null, { status: 204, headers: { ...ACTION_HEADERS, "access-control-max-age": "86400" } });
}

/**
 * The request's own origin, so the card's links and callbacks point back at
 * whoever served it (a preview, localhost). Never x-forwarded-host: the GET
 * card is CDN-cached, and a forged header must not rewrite its links.
 */
export function originOf(request: Request): string {
  return new URL(request.url).origin;
}

/** The promise's value, or null if it fails or takes longer than `ms`. */
export function withDeadline<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p.catch(() => null), new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)))]).finally(() => clearTimeout(timer));
}

/** Every answer, errors included, is a spec error body with CORS on. */
async function guarded(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (e) {
    console.error("[actions/odds]", e);
    return fail(500, "Brace couldn't answer just now. Try again in a moment.");
  }
}

export function getCard(request: Request, wallet: string | null): Promise<Response> {
  return guarded(async () => {
    if (!getLimit(clientKey(request.headers))) return fail(429, "Too many requests; try again in a minute.");
    const base = originOf(request);
    if (!wallet) return actionJson(introAction(base), 200, { "cache-control": "public, s-maxage=300, stale-while-revalidate=3600" });
    const address = parseAddress(wallet);
    if (!address) return fail(400, "That is not a Solana wallet address.");
    const w = await walletOdds(address, Date.now());
    const card = walletAction(base, w);
    return actionJson(card, 200, { "cache-control": card.disabled || w.phoenix === "down" ? "no-store" : "public, s-maxage=15, stale-while-revalidate=60" });
  });
}

export function postAction(request: Request): Promise<Response> {
  return guarded(async () => {
    if (!postLimit(clientKey(request.headers))) return fail(429, "Too many requests; try again in a minute.");
    const url = new URL(request.url);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return fail(400, "Expected a JSON body with your account.");
    }
    const raw = body && typeof body === "object" ? (body as { account?: unknown }).account : undefined;
    const account = typeof raw === "string" ? parseAddress(raw) : null;
    if (!account) return fail(400, "That is not a Solana wallet address.");
    const base = originOf(request);
    const now = Date.now();
    const what = url.searchParams.get("do");

    if (what === "check") {
      const card: ActionCard = walletAction(base, await walletOdds(account, now), { owner: true });
      return actionJson({ type: "post", links: { next: { type: "inline", action: card } } }, 200, { "cache-control": "no-store" });
    }

    if (what === "reduce") {
      const key = url.searchParams.get("key") ?? "";
      const lev = Number(url.searchParams.get("lev"));
      const forWallet = parseAddress(url.searchParams.get("w") ?? "");
      if (!/^[A-Za-z0-9._]{1,24}-\d{1,3}$/.test(key) || !(lev >= 1 && lev <= 50) || !forWallet) return fail(400, "That cut link is malformed.");
      // A shared card is someone else's book: its cut is for that wallet only, never the viewer's own position.
      if (forWallet !== account) return fail(403, `This cut is for ${shortAddr(forWallet)}'s position, not your wallet. Tap "My liq odds" to price your own book.`);
      // Size from a fresh read (noResolve skips the 15 s cache and its stale copies): the card may be minutes old.
      const acct = await withDeadline(getAccount(account, { noResolve: true }), FRESH_READ_MS);
      if (!acct) return fail(503, "Phoenix didn't answer in time. Your positions are fine; try again in a few seconds.");
      const p = findPosition(acct, key);
      if (!p) return fail(404, `This wallet has no ${key.split("-")[0]} position on Phoenix to cut.`);
      if (!(p.leverage > lev)) return fail(409, `${p.symbol} is already at ${p.leverage.toFixed(1)}x, at or below ${lev}x.`);
      const size = p.size * (1 - lev / p.leverage);
      const config = readTradeConfig();
      try {
        const built = await buildTransaction({ action: "order", authority: account, symbol: p.symbol, subaccountIndex: p.subaccountIndex, side: reducingOrderSide(p.side), size, reduceOnly: true, slippageBps: config.defaultSlippageBps });
        if (!built.simulation.ok) return fail(422, built.simulation.error ?? "Phoenix would reject this order right now.");
        // The card after it lands: this position at the leverage this link cuts to.
        const ctx = await riskContext(now);
        const line = phoenixLine(p, ctx.events, ctx.classOf, now, lev);
        return actionJson(
          {
            type: "transaction",
            transaction: built.transaction,
            message: `${built.summary}. Reduce-only, slippage capped at ${(config.defaultSlippageBps / 100).toFixed(2)}%.`,
            ...(line.cut ? { links: { next: { type: "inline", action: cutDoneAction(base, account, line) } } } : {}),
          },
          200,
          { "cache-control": "no-store" },
        );
      } catch (e) {
        if (e instanceof TradeError) return fail(e.status >= 400 && e.status < 600 ? e.status : 400, e.message);
        // Blockhash, priority fees or the simulation RPC: an upstream failure, not a bug here.
        console.error("[actions/odds] build", e);
        return fail(502, "Brace couldn't reach Phoenix or Solana to build the order. Try again in a moment.");
      }
    }

    return fail(400, "Unknown action.");
  });
}
