/**
 * Trading configuration, read once from the environment.
 *
 * Server-only values (RPC URL with an API key) never reach the browser; the
 * browser talks to /api/trade/* which owns the RPC connection.
 */

export interface TradeConfig {
  /** Solana JSON-RPC endpoint used for blockhash, simulation and sending. */
  rpcUrl: string;
  /** Phoenix REST API base. */
  phoenixApiUrl: string;
  /**
   * Flight builder authority. Orders are Flight-routed only when this is set
   * AND feeBps > 0; until the captain registers a builder code, orders go
   * straight to Phoenix with no builder fee.
   */
  builderAuthority: string | null;
  builderPdaIndex: number;
  builderSubaccountIndex: number;
  /** Builder fee in bps (Flight caps it at 10 on-chain). */
  builderFeeBps: number;
  /** Default and hard max slippage caps for market orders, bps. */
  defaultSlippageBps: number;
  maxSlippageBps: number;
  /** Priority fee, micro-lamports per compute unit (floor; raised to the recent p75). */
  priorityFeeMicroLamports: number;
  /** Ceiling on the priority fee so a fee spike cannot drain a small wallet. */
  maxPriorityFeeMicroLamports: number;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function int(v: string | undefined, fallback: number, min: number, max: number): number {
  const n = v === undefined || v === "" ? NaN : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function readTradeConfig(env: Record<string, string | undefined> = process.env): TradeConfig {
  const builder = env.BRACE_BUILDER_AUTHORITY?.trim() || null;
  const feeBps = int(env.BRACE_BUILDER_FEE_BPS, 0, 0, 10);
  return {
    rpcUrl: env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com",
    phoenixApiUrl: env.PHOENIX_API_URL?.trim() || "https://perp-api.phoenix.trade",
    builderAuthority: builder && BASE58.test(builder) ? builder : null,
    builderPdaIndex: int(env.BRACE_BUILDER_PDA_INDEX, 0, 0, 255),
    builderSubaccountIndex: int(env.BRACE_BUILDER_SUBACCOUNT_INDEX, 0, 0, 255),
    builderFeeBps: builder ? feeBps : 0,
    defaultSlippageBps: int(env.BRACE_DEFAULT_SLIPPAGE_BPS, 50, 1, 500),
    maxSlippageBps: int(env.BRACE_MAX_SLIPPAGE_BPS, 300, 1, 1_000),
    priorityFeeMicroLamports: int(env.BRACE_PRIORITY_FEE_MICROLAMPORTS, 20_000, 0, 50_000_000),
    maxPriorityFeeMicroLamports: int(env.BRACE_MAX_PRIORITY_FEE_MICROLAMPORTS, 2_000_000, 0, 50_000_000),
  };
}

/** Flight routing is on whenever a builder authority is set (the fee may be 0). */
export function flightEnabled(c: TradeConfig): boolean {
  return c.builderAuthority !== null;
}
