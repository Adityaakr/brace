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
import { ACTION_HEADERS, cutDoneAction, introAction, walletAction, type ActionCard } from "../../../_lib/blink";
import { walletOdds } from "../../../_lib/walletOdds";

const getLimit = rateLimiter(60, 60_000);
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

export async function getCard(request: Request, wallet: string | null): Promise<Response> {
  if (!getLimit(clientKey(request.headers))) return fail(429, "Too many requests; try again in a minute.");
  const base = originOf(request);
  if (!wallet) return actionJson(introAction(base), 200, { "cache-control": "public, s-maxage=300, stale-while-revalidate=3600" });
  const address = parseAddress(wallet);
  if (!address) return fail(400, "That is not a Solana wallet address.");
  const card = walletAction(base, await walletOdds(address, Date.now()));
  return actionJson(card, 200, { "cache-control": card.disabled ? "no-store" : "public, s-maxage=15, stale-while-revalidate=60" });
}

export async function postAction(request: Request): Promise<Response> {
  if (!postLimit(clientKey(request.headers))) return fail(429, "Too many requests; try again in a minute.");
  const url = new URL(request.url);
  let body: { account?: unknown };
  try {
    body = (await request.json()) as { account?: unknown };
  } catch {
    return fail(400, "Expected a JSON body with your account.");
  }
  const account = typeof body.account === "string" ? parseAddress(body.account) : null;
  if (!account) return fail(400, "That is not a Solana wallet address.");
  const base = originOf(request);
  const now = Date.now();
  const what = url.searchParams.get("do");

  if (what === "check") {
    const card: ActionCard = walletAction(base, await walletOdds(account, now));
    return actionJson({ type: "post", links: { next: { type: "inline", action: card } } }, 200, { "cache-control": "no-store" });
  }

  if (what === "reduce") {
    const key = url.searchParams.get("key") ?? "";
    const lev = Number(url.searchParams.get("lev"));
    if (!/^[A-Za-z0-9._]{1,24}-\d{1,3}$/.test(key) || !(lev >= 1 && lev <= 50)) return fail(400, "That cut link is malformed.");
    // Re-read the signer's own position now: the card may be minutes old, or someone else's.
    const acct = await getAccount(account).catch(() => null);
    if (!acct) return fail(502, "Phoenix didn't answer in time. Your positions are fine; try again in a few seconds.");
    const p = findPosition(acct, key);
    if (!p) return fail(404, `This wallet has no ${key.split("-")[0]} position on Phoenix to cut.`);
    if (!(p.leverage > lev)) return fail(409, `${p.symbol} is already at ${p.leverage.toFixed(1)}x, at or below ${lev}x.`);
    const size = p.size * (1 - lev / p.leverage);
    const config = readTradeConfig();
    try {
      const built = await buildTransaction({ action: "order", authority: account, symbol: p.symbol, subaccountIndex: p.subaccountIndex, side: reducingOrderSide(p.side), size, reduceOnly: true, slippageBps: config.defaultSlippageBps });
      if (!built.simulation.ok) return fail(422, built.simulation.error ?? "Phoenix would reject this order right now.");
      // The card after it lands: re-price the line at the new size.
      const w = await walletOdds(account, now, { jupiter: false });
      const line = w.lines.find((l) => l.key === key);
      return actionJson(
        {
          type: "transaction",
          transaction: built.transaction,
          message: `${built.summary}. Reduce-only, slippage capped at ${(config.defaultSlippageBps / 100).toFixed(2)}%.`,
          ...(line?.cut ? { links: { next: { type: "inline", action: cutDoneAction(base, account, line) } } } : {}),
        },
        200,
        { "cache-control": "no-store" },
      );
    } catch (e) {
      if (e instanceof TradeError) return fail(e.status >= 400 && e.status < 600 ? e.status : 400, e.message);
      console.error("[actions/odds]", e);
      return fail(502, "Could not reach Phoenix or Solana to build this order. Try again in a moment.");
    }
  }

  return fail(400, "Unknown action.");
}
