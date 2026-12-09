import { instrument } from "@/lib/stats/counters";
import { parseAddress } from "@/lib/phoenix/address";
import { getAccount } from "@/lib/phoenix/trader";
import { walletBalances } from "../../../../_lib/balances";
import { cacheHeaders, clientKey, error, json, rateLimiter, r } from "../../_lib/http";

export const maxDuration = 15;
const limit = rateLimiter(90, 60_000);

/**
 * GET /api/v1/balances/{address}
 * What the account menu shows for a wallet: SOL and USDC in the wallet, and
 * the Phoenix account's equity. Three reads in parallel (two RPC, one
 * Phoenix, cached 15 s per wallet); each one failing leaves its field null
 * instead of failing the call. CDN-cached 10 s.
 */
async function handleGET(request: Request, ctx: RouteContext<"/api/v1/balances/[address]">) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const { address: raw } = await ctx.params;
  const address = parseAddress(decodeURIComponent(raw));
  if (!address) return error(400, "invalid_address", "Not a Solana address.");
  const [bal, acct] = await Promise.all([walletBalances(address), getAccount(address).then((v) => ({ status: "fulfilled" as const, value: v }), () => ({ status: "rejected" as const }))]);
  return json(
    {
      address,
      sol: bal.sol === null ? null : r(bal.sol, 6),
      usdc: bal.usdc === null ? null : r(bal.usdc, 6),
      phoenix:
        acct.status === "fulfilled"
          ? { hasAccount: !acct.value.empty, equity: r(acct.value.totalEquity, 2), positions: acct.value.positions.length }
          : null,
    },
    { headers: cacheHeaders(10, 30) },
  );
}

export const GET = instrument("v1/balances/[address]", handleGET);
