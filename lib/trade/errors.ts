/**
 * Turn RPC, program and wallet failures into one sentence a trader can act on.
 * Pure: no SDK imports, so the browser bundle can use it too.
 */

const BY_NAME: Record<string, string> = {
  MarginInsufficient:
    "Not enough margin for this order. Cut less, add collateral, or close a different position first.",
  CollateralInsufficient: "Not enough USDC in the source account to move that much.",
  CollateralNegativeBalance: "The account's collateral balance is negative; settle funding before moving margin.",
  TraderNotInitialized: "This wallet has no Phoenix trader account yet. Open Phoenix once to create it.",
  OrderZeroSize: "The order rounds to zero lots on this market. Choose a larger size.",
  OrderZeroPrice: "Phoenix has no usable price for this market right now. Try again in a moment.",
  OrderInvalidPacket: "Phoenix rejected the order parameters. Refresh the ticket and try again.",
  StopLossNoPosition: "There is no open position left to act on.",
  MarketNoPositionToSettle: "There is no open position left to act on.",
};

const BY_TX_ERROR: Record<string, string> = {
  BlockhashNotFound: "The transaction expired before it landed. Rebuild and sign again.",
  AccountNotFound: "The fee payer has no SOL. Add a little SOL (about 0.01) to pay network fees.",
  // What simulation returns for a wallet that has never held SOL (seen on devnet, Dec 8 2026).
  InvalidAccountForFee: "This wallet has no SOL to pay the network fee. Add a little SOL (about 0.01) and try again.",
  SignatureFailure:
    "The transaction was signed by a different wallet than the one it was built for. Reconnect the wallet that owns this position and sign again.",
  InsufficientFundsForFee: "Not enough SOL to pay the network fee. Add about 0.01 SOL to this wallet.",
  InsufficientFundsForRent: "Not enough SOL to cover account rent for this step. Add about 0.01 SOL.",
  AlreadyProcessed: "This transaction already landed.",
  InvalidProgramForExecution: "The network could not run the Phoenix program (wrong cluster or RPC). Check SOLANA_RPC_URL points at mainnet.",
  ProgramAccountNotFound: "The Phoenix program is not on this network. Check SOLANA_RPC_URL points at mainnet.",
};

const BY_LOG: [RegExp, string][] = [
  // RPC errors that arrive as text (a refused sendTransaction), not as a structured `err`.
  [/signature verification fail|invalid signature/i,
    "The transaction was signed by a different wallet than the one it was built for. Reconnect the wallet that owns this position and sign again."],
  [/blockhash not found/i, "The transaction expired before it landed. Rebuild and sign again."],
  [/invalid ?account ?for ?fee|could not be used to pay fee/i,
    "This wallet has no SOL to pay the network fee. Add a little SOL (about 0.01) and try again."],
  [/reduce[ _-]?only/i, "Reduce-only check failed: the position is already smaller than the cut. Refresh the ticket."],
  [/slippage|price limit|did not fill|not fully filled|min(?:imum)? .*fill/i,
    "Not enough liquidity inside your slippage cap. Raise the cap or cut a smaller size."],
  [/insufficient margin|margin check/i,
    "Not enough margin for this order. Cut less, add collateral, or close a different position first."],
  [/insufficient (?:funds|lamports)/i, "Not enough SOL to pay fees. Add about 0.01 SOL to this wallet."],
  [/exceeded (?:CUs|compute)|computational budget exceeded/i,
    "The transaction ran out of compute. Try again; Brace will raise the limit."],
  [/market (?:is )?(?:paused|halted|closed|inactive)/i, "This market is not trading right now."],
];

/** The fallback when nothing more specific is known. */
export const SIMULATION_FAILED = "The simulation failed. Nothing was sent. Open details for the program logs.";

export interface SimFailureInput {
  /** RPC `err` object or string. */
  err: unknown;
  logs?: readonly string[] | null;
  /** Program error name decoded from the IDL, when available. */
  programErrorName?: string | null;
  programErrorMessage?: string | null;
}

export function humanizeSimulationError({ err, logs, programErrorName, programErrorMessage }: SimFailureInput): string {
  if (programErrorName && BY_NAME[programErrorName]) return BY_NAME[programErrorName];
  if (typeof err === "string" && BY_TX_ERROR[err]) return BY_TX_ERROR[err];
  if (err && typeof err === "object") {
    const key = Object.keys(err)[0];
    if (key && BY_TX_ERROR[key]) return BY_TX_ERROR[key];
  }
  const text = [...(logs ?? []), ...(typeof err === "string" ? [err] : [])].join("\n");
  for (const [re, msg] of BY_LOG) if (re.test(text)) return msg;
  if (programErrorMessage) return `Phoenix rejected the transaction: ${programErrorMessage}.`;
  return SIMULATION_FAILED;
}

/** Wallet adapters reject with assorted shapes; normalise the common ones. */
export function humanizeWalletError(e: unknown): { message: string; rejected: boolean } {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e ?? "");
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 4001 || /reject|declin|cancel|denied/i.test(raw)) {
    return { message: "You declined in your wallet. Nothing was sent.", rejected: true };
  }
  if (/not connected|no account|disconnected/i.test(raw)) {
    return { message: "Your wallet disconnected. Connect again to continue.", rejected: false };
  }
  if (/locked/i.test(raw)) return { message: "Unlock your wallet and try again.", rejected: false };
  if (/timeout|timed out/i.test(raw)) {
    return { message: "The wallet did not answer in time. Open it and try again.", rejected: false };
  }
  return { message: `Wallet error: ${raw.slice(0, 160)}`, rejected: false };
}

/** Keep the logs that matter: program errors and the tail, capped. */
export function trimLogs(logs: readonly string[] | null | undefined, max = 30): string[] {
  if (!logs?.length) return [];
  if (logs.length <= max) return [...logs];
  return [...logs.slice(0, 8), `… ${logs.length - max} lines …`, ...logs.slice(-(max - 9))];
}
