"use client";

/**
 * One account model for the whole app. Read it with `useBraceAccount()`;
 * sign with `useBraceSigner(owner)` (or `signWithBrace` outside React).
 *
 * A trader is signed in one of two ways:
 * - **email** (Privy): the identity is the email, the signer is the Privy
 *   embedded Solana wallet created on first sign-in;
 * - **wallet**: Phantom, Solflare, Backpack or another browser wallet,
 *   connected directly; the identity is the wallet's address.
 * An email trader can also connect a browser wallet and choose which one
 * signs. Whichever is chosen is `signer`: the address every on-chain action
 * (Phoenix orders and transfers, Timeout plays, covers, World buys) is signed
 * by, and the account the portfolio reads.
 */
import { useCallback } from "react";
import { closeConnect, signIn, signOut, useAuth } from "@/lib/auth/store";
import { useBalances, type Balances } from "./balance";
import { braceNetwork, type BraceNetwork } from "./network";
import { signAndSendWithBrace, signWithBrace, type SignOptions } from "./signer";
import { disconnect, disconnectBrowser, selectSigner, useWallet, type SignerKind, type SignerSource } from "./store";

export type { Balances } from "./balance";
export type { BraceNetwork } from "./network";
export type { SignerKind, SignerSource } from "./store";

export interface BraceIdentity {
  /** How the trader signed in. */
  kind: "email" | "wallet" | "other";
  /** The email, or the wallet's short address. */
  label: string;
}

export interface BraceAccount {
  /** Email sign-in is available on this deployment (a Privy app id is set). Wallets always are. */
  emailEnabled: boolean;
  /**
   * signed-out: nothing connected · restoring: a saved session or wallet is reconnecting ·
   * creating-wallet: signed in by email, the embedded wallet is being made · signed-in: a signer is ready.
   */
  status: "signed-out" | "restoring" | "creating-wallet" | "signed-in";
  identity: BraceIdentity | null;
  /** The wallet that signs every Brace transaction. */
  signer: SignerSource | null;
  /** Every wallet the trader can switch the signer to (embedded and browser). */
  signers: SignerSource[];
  /** The cluster this deployment signs for. */
  network: BraceNetwork;
  /** The signer's SOL, USDC and Phoenix equity (null until read). */
  balances: Balances | null;
  /** A balance read is running (the last value stays on screen). */
  balancesLoading: boolean;
  /** The connect modal is open. */
  connectOpen: boolean;
  /**
   * Signed in by email, no Brace wallet, and no attempt running: creating it failed
   * (or never ran). Offer "Try again" (retryCreateWallet).
   */
  walletRetry: boolean;
  error: string | null;
}

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function useBraceAccount(opts: { pollBalances?: number } = {}): BraceAccount {
  const auth = useAuth();
  const w = useWallet();
  const signer: SignerSource | null = w.status === "connected" && w.address && w.kind ? { kind: w.kind, address: w.address, name: w.name ?? "Wallet", icon: w.icon } : null;
  const bal = useBalances(signer?.address ?? null, opts.pollBalances ?? 45_000);
  const signers = [w.embedded, w.browser].filter((x): x is SignerSource => Boolean(x));

  let identity: BraceIdentity | null = null;
  if (auth.authenticated && auth.user) identity = { kind: auth.user.method === "email" ? "email" : auth.user.method === "wallet" ? "wallet" : "other", label: auth.user.label };
  else if (w.browser) identity = { kind: "wallet", label: shortAddress(w.browser.address) };

  const status: BraceAccount["status"] = signer
    ? "signed-in"
    : auth.authenticated
      ? "creating-wallet"
      : auth.phase === "loading" || (w.status === "connecting" && !w.connecting)
        ? "restoring"
        : "signed-out";

  return {
    emailEnabled: auth.configured,
    status,
    identity,
    signer,
    signers,
    network: braceNetwork(),
    balances: bal.value,
    balancesLoading: bal.loading,
    connectOpen: auth.modal !== null,
    error: auth.error ?? w.error,
    walletRetry: auth.authenticated && auth.phase === "ready" && !auth.creatingWallet && auth.wallets.length === 0,
  };
}

/** Open the connect modal: email and wallets, or wallets only (to add or switch a signer). */
export function openConnect(view: "all" | "wallets" = "all"): void {
  signIn(view);
}
export { closeConnect };

/** Make one of the trader's connected wallets the signer. */
export function switchSigner(kind: SignerKind): void {
  selectSigner(kind);
}

/** Disconnect only the browser wallet (an email session stays signed in). */
export async function disconnectWallet(): Promise<void> {
  await disconnectBrowser();
}

/** Sign out of everything: the email session and any browser wallet. */
export async function signOutBrace(): Promise<void> {
  await Promise.all([signOut().catch(() => undefined), disconnect()]);
}

export type SignerState = "ready" | "none" | "other";

/**
 * Can the active signer sign for `owner`? `ready`: yes · `none`: no wallet ·
 * `other`: a different wallet is the signer. `sign` runs the one signer path
 * (lib/wallet/signer.ts) with `owner` enforced.
 */
export function useBraceSigner(owner?: string | null) {
  const w = useWallet();
  const address = w.status === "connected" ? w.address : null;
  const state: SignerState = !address ? "none" : owner && address !== owner ? "other" : "ready";
  const sign = useCallback((tx: Uint8Array, opts: SignOptions = {}) => signWithBrace(tx, { owner, ...opts }), [owner]);
  const signAndSend = useCallback((tx: Uint8Array, opts: SignOptions = {}) => signAndSendWithBrace(tx, { owner, ...opts }), [owner]);
  return { state, address, kind: w.kind, name: w.name, sign, signAndSend };
}
