import { instrument } from "@/lib/stats/counters";
import { getDefaultDeps } from "@/lib/trade/server/build";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";

const limit = rateLimiter(60, 60_000);
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

interface TokenAccounts {
  value: { account: { data: { parsed: { info: { tokenAmount: { uiAmount: number | null } } } } } }[];
}

/**
 * GET /api/trade/balance?owner=<address>
 * USDC and SOL held in the wallet itself (not on Phoenix), for the deposit
 * dialog and the "fee payer has no SOL" check. Read-only; through Brace's RPC
 * so the browser never needs an RPC key.
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) return Response.json({ error: "Too many requests." }, { status: 429 });
  const owner = new URL(request.url).searchParams.get("owner") ?? "";
  if (!ADDRESS.test(owner)) return Response.json({ error: "owner must be a Solana address." }, { status: 400 });
  const { rpc } = getDefaultDeps();
  try {
    const [tokens, lamports] = await Promise.all([
      rpc.call<TokenAccounts>("getTokenAccountsByOwner", [owner, { mint: USDC_MINT }, { encoding: "jsonParsed", commitment: "confirmed" }], undefined, { retries: 1 }),
      rpc.call<{ value: number }>("getBalance", [owner, { commitment: "confirmed" }], undefined, { retries: 1 }),
    ]);
    const usdc = tokens.value.reduce((s, a) => s + (a.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0);
    return Response.json({ owner, usdc, sol: lamports.value / 1e9 }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "Could not read the wallet balance." }, { status: 502 });
  }
}

export const GET = instrument("trade/balance", handleGET);
