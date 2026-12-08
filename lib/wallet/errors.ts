/**
 * Every way a signature can fail, as one typed error with a sentence a
 * trader can act on and what to do next. Pure (no wallet or SDK imports), so
 * server code, tests and every ticket share one wording.
 *
 * Wallets reject in assorted shapes: Phantom and Solflare throw
 * `{ code: 4001, message: "User rejected the request." }`, Privy's embedded
 * wallet throws "User rejected request" or `exited_auth_flow`, Backpack
 * throws plain strings. `toSignerError` normalises all of them.
 */

export type SignerErrorCode =
  /** No wallet is connected, or the one that was went away. */
  | "no-wallet"
  /** A wallet is connected, but not the one that owns the account being acted on. */
  | "wrong-wallet"
  /** The trader declined in the wallet. */
  | "rejected"
  /** The wallet is on another cluster, or does not support this one. */
  | "wrong-network"
  /** Not enough SOL for the network fee (or rent). */
  | "insufficient-sol"
  /** The transaction's blockhash expired before it was signed or landed. */
  | "expired-blockhash"
  /** The wallet is locked or not ready. */
  | "locked"
  /** The wallet never answered. */
  | "timeout"
  /** The wallet cannot sign Solana transactions for Brace to relay. */
  | "unsupported"
  | "failed";

/** What the ticket offers next. */
export type SignerRecovery = "retry" | "rebuild" | "connect" | "switch" | "fund" | "unlock";

const RECOVERY: Record<SignerErrorCode, SignerRecovery> = {
  "no-wallet": "connect",
  "wrong-wallet": "switch",
  rejected: "retry",
  "wrong-network": "switch",
  "insufficient-sol": "fund",
  "expired-blockhash": "rebuild",
  locked: "unlock",
  timeout: "retry",
  unsupported: "switch",
  failed: "retry",
};

export class SignerError extends Error {
  readonly code: SignerErrorCode;
  readonly recovery: SignerRecovery;
  constructor(code: SignerErrorCode, message: string) {
    super(message);
    this.name = "SignerError";
    this.code = code;
    this.recovery = RECOVERY[code];
  }
  /** The trader said no: not a fault, nothing was sent. */
  get rejected(): boolean {
    return this.code === "rejected";
  }
}

export const SIGNER_MESSAGES: Record<SignerErrorCode, string> = {
  "no-wallet": "No wallet is connected. Sign in or connect a wallet to continue.",
  "wrong-wallet": "The connected wallet does not own this account. Switch to the wallet that does.",
  rejected: "You declined in your wallet. Nothing was sent.",
  "wrong-network": "Your wallet is on a different Solana network. Switch it to the network Brace shows, then try again.",
  "insufficient-sol": "Not enough SOL to pay the network fee. Add about 0.01 SOL to this wallet, then try again.",
  "expired-blockhash": "The transaction expired before it was signed. Review it again to get a fresh one.",
  locked: "Your wallet is locked. Unlock it, then try again.",
  timeout: "The wallet did not answer in time. Open it and try again. Nothing was sent.",
  unsupported: "This wallet cannot sign Solana transactions for Brace. Connect Phantom, Solflare or Backpack, or sign in with email.",
  failed: "The wallet could not sign this transaction. Try again.",
};

export function signerError(code: SignerErrorCode, message = SIGNER_MESSAGES[code]): SignerError {
  return new SignerError(code, message);
}

function rawText(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  if (typeof e === "string") return e;
  if (e && typeof e === "object") {
    const o = e as { message?: unknown; error?: unknown };
    if (typeof o.message === "string") return o.message;
    if (typeof o.error === "string") return o.error;
    try {
      return JSON.stringify(e);
    } catch {
      return String(e);
    }
  }
  return String(e ?? "");
}

/** How Phantom, Solflare, Backpack, Privy and the Wallet Standard say the person declined. */
const DECLINE =
  /\b(?:user|you) (?:have |has )?(?:rejected|denied|declined|cancell?ed|closed|exited|aborted)\b|\b(?:rejected|denied|declined|cancell?ed) by (?:the )?user\b|^(?:Error: )?(?:transaction|request|signature|signing|approval) (?:was )?(?:rejected|cancell?ed|declined|denied)\b|\bexited_auth_flow\b|\bclosed (?:the )?(?:modal|window|popup)\b|\buser abort/i;

/** Classify anything a wallet (or the relay) threw. A SignerError passes through. */
export function toSignerError(e: unknown): SignerError {
  if (e instanceof SignerError) return e;
  const raw = rawText(e);
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 4001) return signerError("rejected");
  // Specific causes first: "Transaction rejected: Blockhash not found" is an expiry, not a decline.
  if (/blockhash|block height exceeded|transaction.*expired|expired.*transaction/i.test(raw)) return signerError("expired-blockhash");
  if (/insufficient (?:funds|lamports|sol)|InsufficientFundsFor(?:Fee|Rent)|AccountNotFound|attempt to debit an account but found no record|has no SOL|not enough SOL/i.test(raw)) return signerError("insufficient-sol");
  if (/wrong (?:network|cluster|chain)|unsupported (?:network|cluster|chain)|invalid (?:network|cluster|chain)|chain (?:is )?not supported|cluster mismatch/i.test(raw)) return signerError("wrong-network");
  // A decline is the person saying no, worded as such: not any text with "cancel" in it (a CancelOrder log).
  if (DECLINE.test(raw)) return signerError("rejected");
  if (/\blocked\b|\bunlock|\bnot ready\b|WalletNotReady/i.test(raw)) return signerError("locked");
  if (code === 4100 || /not connected|no account|disconnected|not authori[sz]ed|WalletNotConnected/i.test(raw)) return signerError("no-wallet", "Your wallet disconnected or has not approved Brace. Connect it again to continue.");
  if (/timeout|timed out|did not answer/i.test(raw)) return signerError("timeout");
  if (/cannot sign|not supported|does not support|unsupported/i.test(raw)) return signerError("unsupported");
  return signerError("failed", `The wallet could not sign: ${raw.replace(/^Error: /, "").slice(0, 160)}`);
}
