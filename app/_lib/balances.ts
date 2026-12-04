/**
 * A wallet's spendable balances: SOL and USDC in the wallet itself (two RPC
 * reads). Each failing read is null rather than an error, so the portfolio
 * and the account menu always render.
 */
import { readTradeConfig } from "@/lib/trade/config";
import { createRpc } from "@/lib/trade/server/rpc";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
let rpc: ReturnType<typeof createRpc> | null = null;

interface TokenAccounts {
  value: { account: { data: { parsed: { info: { tokenAmount: { uiAmount: number | null } } } } } }[];
}

export async function walletBalances(address: string): Promise<{ sol: number | null; usdc: number | null }> {
  rpc ??= createRpc(readTradeConfig().rpcUrl);
  const opts = { timeoutMs: 4_000, retries: 1 };
  const [sol, usdc] = await Promise.allSettled([
    rpc.call<{ value: number }>("getBalance", [address, { commitment: "confirmed" }], undefined, opts),
    rpc.call<TokenAccounts>("getTokenAccountsByOwner", [address, { mint: USDC_MINT }, { encoding: "jsonParsed", commitment: "confirmed" }], undefined, opts),
  ]);
  return {
    sol: sol.status === "fulfilled" ? sol.value.value / 1e9 : null,
    usdc: usdc.status === "fulfilled" ? usdc.value.value.reduce((a, x) => a + (x.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0) : null,
  };
}
