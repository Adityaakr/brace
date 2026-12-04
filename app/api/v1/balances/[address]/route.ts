import { parseAddress } from "@/lib/phoenix/address";
import { getAccount } from "@/lib/phoenix/trader";
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc } from "@/lib/trade/server/rpc";
import { cacheHeaders, clientKey, error, json, rateLimiter, r } from "../../_lib/http";

export const maxDuration = 15;
const limit = rateLimiter(90, 60_000);
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
let rpc: ReturnType<typeof createRpc> | null = null;

interface TokenAccounts {
  value: { account: { data: { parsed: { info: { tokenAmount: { uiAmount: number | null } } } } } }[];
}

/**
 * GET /api/v1/balances/{address}
 * What the account menu shows for a wallet: SOL and USDC in the wallet, and
 * the Phoenix account's equity. Three reads in parallel (two RPC, one
 * Phoenix, cached 15 s per wallet); each one failing leaves its field null
 * instead of failing the call. CDN-cached 10 s.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/v1/balances/[address]">) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const { address: raw } = await ctx.params;
  const address = parseAddress(decodeURIComponent(raw));
  if (!address) return error(400, "invalid_address", "Not a Solana address.");
  rpc ??= createRpc(readTradeConfig().rpcUrl);
  const opts = { timeoutMs: 4_000, retries: 1 };
  const [sol, usdc, acct] = await Promise.allSettled([
    rpc.call<{ value: number }>("getBalance", [address, { commitment: "confirmed" }], undefined, opts),
    rpc.call<TokenAccounts>("getTokenAccountsByOwner", [address, { mint: USDC_MINT }, { encoding: "jsonParsed", commitment: "confirmed" }], undefined, opts),
    getAccount(address),
  ]);
  return json(
    {
      address,
      sol: sol.status === "fulfilled" ? r(sol.value.value / 1e9, 6) : null,
      usdc:
        usdc.status === "fulfilled"
          ? r(usdc.value.value.reduce((a, x) => a + (x.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0), 6)
          : null,
      phoenix:
        acct.status === "fulfilled"
          ? { hasAccount: !acct.value.empty, equity: r(acct.value.totalEquity, 2), positions: acct.value.positions.length }
          : null,
    },
    { headers: cacheHeaders(10, 30) },
  );
}
