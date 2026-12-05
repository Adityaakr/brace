import { parseAddress } from "@/lib/phoenix/address";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { safeDecode } from "../../_lib/blink";
import { embedHtml } from "../../_lib/embed";
import { walletOdds } from "../../_lib/walletOdds";

export const maxDuration = 20;
const limit = rateLimiter(120, 60_000);

/**
 * GET /embed/<wallet>[?theme=light&max=4]: a wallet's liq odds as a card any
 * site or wallet can iframe. Its own document (no site chrome, no script),
 * framable from anywhere (web pages, extension popups, in-app webviews),
 * CDN-cached 15 s like the wallet's positions.
 */
export async function GET(request: Request, ctx: { params: Promise<{ address: string }> }) {
  const html = (body: string, status: number, cache: string) =>
    new Response(body, {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": cache,
        // No frame-ancestors on purpose: "*" would still refuse non-network schemes
        // (a wallet extension's chrome-extension:// page), and framing is the point.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        "referrer-policy": "strict-origin-when-cross-origin",
        "x-content-type-options": "nosniff",
      },
    });
  if (!limit(clientKey(request.headers))) return html("<!doctype html><p>Too many requests; this card refreshes in a minute.</p>", 429, "no-store");
  const address = parseAddress(safeDecode((await ctx.params).address));
  if (!address) return html("<!doctype html><p>That is not a Solana wallet address.</p>", 400, "public, max-age=300");
  const url = new URL(request.url);
  const theme = url.searchParams.get("theme") === "light" ? "light" : "dark";
  const max = Math.min(8, Math.max(1, Number(url.searchParams.get("max")) || 4));
  const w = await walletOdds(address, Date.now());
  return html(embedHtml(w, url.origin, { theme, max }), 200, w.phoenix === "down" ? "no-store" : "public, s-maxage=15, stale-while-revalidate=60");
}
