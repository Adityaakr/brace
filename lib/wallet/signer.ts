"use client";

/**
 * The one signer path. Every Brace transaction (Phoenix orders and
 * transfers, Timeout plays, market covers, World buys) is built and simulated
 * on the server, then signed here by the trader's active wallet: the Privy
 * embedded wallet of an email sign-in, or Phantom, Solflare or another
 * browser wallet connected directly. Brace never holds a key.
 *
 * Before the wallet is asked, three checks run, so a doomed request never
 * pops a wallet: a wallet is connected, it is the account's owner, it
 * supports this cluster, and (when Brace has read its balance) it has SOL for
 * the fee. Whatever the wallet throws comes back as a `SignerError` with one
 * sentence and a recovery (retry, rebuild, connect, switch, fund, unlock).
 */
import { knownSol, refreshBalances } from "./balance";
import { signerError, toSignerError, SignerError } from "./errors";
import { braceNetwork } from "./network";
import { activeChains, canSignCurrent, signAndSendTransaction, signTransaction, walletSnapshot } from "./store";

export { SignerError, toSignerError } from "./errors";
export type { SignerErrorCode, SignerRecovery } from "./errors";

/** Below this, a Solana fee (5,000 lamports plus priority) cannot be paid. */
export const MIN_FEE_SOL = 0.00002;
/** A wallet that never answers is given up on after this long; nothing it signs later is sent. */
export const SIGN_TIMEOUT_MS = 120_000;

export interface SignOptions {
  /** The account the transaction acts for; signing refuses another wallet. */
  owner?: string | null;
  /** Override the fee floor (SOL), e.g. a step that also pays rent. */
  minSol?: number;
  /** Give up waiting on the wallet after this long (default two minutes). */
  timeoutMs?: number;
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** The checks that run before a wallet is asked. Returns the signer's address. */
export function preflight(opts: SignOptions = {}): string {
  const w = walletSnapshot();
  if (w.status !== "connected" || !w.address) throw signerError("no-wallet");
  if (opts.owner && w.address !== opts.owner) {
    throw signerError("wrong-wallet", `This account belongs to ${short(opts.owner)}, but ${w.name ?? "the active wallet"} is ${short(w.address)}. Switch to ${short(opts.owner)} to sign.`);
  }
  const chains = activeChains();
  const net = braceNetwork();
  if (chains.length && !chains.includes(net.chain)) {
    throw signerError("wrong-network", `${w.name ?? "This wallet"} does not offer ${net.label}. Switch the wallet to ${net.label} or use another wallet.`);
  }
  const caps = canSignCurrent();
  if (!caps.sign && !caps.signAndSend) throw signerError("unsupported");
  const sol = knownSol(w.address);
  if (sol !== null && sol < (opts.minSol ?? MIN_FEE_SOL)) {
    throw signerError("insufficient-sol", `${short(w.address)} holds ${sol.toFixed(6)} SOL, not enough for the network fee. Add about 0.01 SOL, then try again.`);
  }
  return w.address;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(signerError("timeout")), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

/** Can the active wallet sign for Brace to relay, or only sign-and-send? */
export function signerMode(): "sign" | "sign-and-send" | null {
  const caps = canSignCurrent();
  return caps.sign ? "sign" : caps.signAndSend ? "sign-and-send" : null;
}

/**
 * `preflight`, but a "not enough SOL" from a balance read before a deposit is
 * checked once more against a fresh read before the trader is refused.
 */
async function preflightFresh(opts: SignOptions): Promise<string> {
  try {
    return preflight(opts);
  } catch (e) {
    const address = walletSnapshot().address;
    if (!(e instanceof SignerError) || e.code !== "insufficient-sol" || !address) throw e;
    await refreshBalances(address);
    return preflight(opts);
  }
}

/**
 * Sign one serialized transaction with the active wallet; returns the signed
 * wire bytes for the server to relay. Throws `SignerError`.
 */
export async function signWithBrace(tx: Uint8Array, opts: SignOptions = {}): Promise<Uint8Array> {
  const address = await preflightFresh(opts);
  if (!canSignCurrent().sign) throw signerError("unsupported", `${walletSnapshot().name ?? "This wallet"} can only sign and send by itself, which this step does not allow. Use another wallet.`);
  try {
    const signed = await withTimeout(signTransaction(tx, address), opts.timeoutMs ?? SIGN_TIMEOUT_MS);
    // The fee is about to be spent: read the balance again shortly after.
    setTimeout(() => void refreshBalances(address), 8_000);
    return signed;
  } catch (e) {
    throw toSignerError(e);
  }
}

/**
 * For wallets that only sign-and-send: the wallet broadcasts it itself.
 * Returns the signature bytes. No timeout: a late answer may still land.
 */
export async function signAndSendWithBrace(tx: Uint8Array, opts: SignOptions = {}): Promise<Uint8Array> {
  const address = await preflightFresh(opts);
  try {
    const sig = await signAndSendTransaction(tx, address);
    setTimeout(() => void refreshBalances(address), 8_000);
    return sig;
  } catch (e) {
    throw toSignerError(e);
  }
}

/** True when `e` is a decline, not a fault (tickets say "nothing was sent" and stay put). */
export function isRejection(e: unknown): boolean {
  return e instanceof SignerError ? e.rejected : toSignerError(e).rejected;
}
