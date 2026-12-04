"use client";

/**
 * Wallet connection as a tiny external store (no React provider, no
 * wallet-adapter UI kit). Wallet Standard discovery finds Phantom, Solflare,
 * Backpack and any other compliant wallet; the discovery module is imported
 * lazily on first use so pages that never touch a wallet ship none of it.
 *
 * Components read it with `useWallet()`; it survives client navigations
 * because it lives at module scope.
 */
import { useSyncExternalStore } from "react";
import type { Wallet, WalletAccount } from "@wallet-standard/base";

const CHAIN = "solana:mainnet" as const;
const LAST_KEY = "brace.wallet.last";

export interface WalletInfo {
  name: string;
  icon: string;
  /** True when it can sign a transaction we relay (preferred path). */
  canSign: boolean;
  /** True when it can only sign-and-send. */
  canSignAndSend: boolean;
}

export interface WalletState {
  ready: boolean;
  wallets: WalletInfo[];
  status: "idle" | "connecting" | "connected" | "error";
  /** Connected wallet name. */
  name: string | null;
  icon: string | null;
  /** Connected account address (base58). */
  address: string | null;
  error: string | null;
}

let state: WalletState = {
  ready: false,
  wallets: [],
  status: "idle",
  name: null,
  icon: null,
  address: null,
  error: null,
};
const listeners = new Set<() => void>();
let registry: Wallet[] = [];
let current: { wallet: Wallet; account: WalletAccount } | null = null;
let init: Promise<void> | null = null;
let offChange: (() => void) | null = null;

/**
 * A wallet that lives outside Wallet Standard: Privy's embedded Solana wallet
 * (or an external wallet Privy linked). The auth layer attaches it with
 * `attachExternalWallet` once the user signs in and detaches it (null) on
 * sign-out; while attached it is the signer for every Brace transaction.
 * The provider SDK stays in the auth layer's lazy chunk; this store only
 * holds the two callbacks.
 */
export interface ExternalWallet {
  /** Label shown in the account menu, e.g. "Privy wallet" or "Phantom (via Privy)". */
  name: string;
  icon?: string;
  address: string;
  /** Sign one serialized transaction; return the signed wire bytes. */
  signTransaction(tx: Uint8Array): Promise<Uint8Array>;
  /** Optional: sign and broadcast; return the signature bytes. */
  signAndSendTransaction?(tx: Uint8Array): Promise<Uint8Array>;
  /** Called when the user disconnects from Brace's menu. */
  disconnect?(): Promise<void> | void;
}
let external: ExternalWallet | null = null;

/** Attach (or with null, detach) the signed-in user's external wallet. */
export function attachExternalWallet(w: ExternalWallet | null): void {
  external = w;
  if (w) {
    set({ status: "connected", name: w.name, icon: w.icon ?? null, address: w.address, error: null });
  } else if (current) {
    set({ status: "connected", name: current.wallet.name, icon: current.wallet.icon, address: current.account.address });
  } else {
    set({ status: "idle", name: null, icon: null, address: null, error: null });
  }
}

function set(patch: Partial<WalletState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function isSolana(w: Wallet): boolean {
  const f = w.features as Record<string, unknown>;
  return w.chains.some((c) => c.startsWith("solana:")) && "standard:connect" in f;
}

function info(w: Wallet): WalletInfo {
  const f = w.features as Record<string, unknown>;
  return {
    name: w.name,
    icon: w.icon,
    canSign: "solana:signTransaction" in f,
    canSignAndSend: "solana:signAndSendTransaction" in f,
  };
}

/** Load Wallet Standard discovery once; returns when the registry is populated. */
export function initWallets(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  init ??= (async () => {
    const { getWallets } = await import("@wallet-standard/app");
    const api = getWallets();
    const refresh = () => {
      registry = api.get().filter(isSolana);
      set({ ready: true, wallets: registry.map(info) });
    };
    refresh();
    api.on("register", () => {
      refresh();
      // Extensions often register after discovery starts: reconnect the last wallet when it shows up.
      void reconnectLast();
    });
    api.on("unregister", refresh);
    await reconnectLast();
  })();
  return init;
}

let reconnecting = false;
/**
 * Silent reconnect to the last wallet used here, if it is installed and still
 * trusts Brace. Runs at discovery and again whenever a wallet registers late
 * (Phantom and Solflare inject after page scripts), at most once at a time.
 */
async function reconnectLast(): Promise<void> {
  if (reconnecting || current || external) return;
  const last = safeGet(LAST_KEY);
  const w = last ? registry.find((x) => x.name === last) : undefined;
  if (!w) return;
  reconnecting = true;
  try {
    await connect(w.name, { silent: true }).catch(() => undefined);
  } finally {
    reconnecting = false;
  }
}

/** The last wallet connected on this device (for "reconnect" prompts), or null. */
export function lastWalletName(): string | null {
  return safeGet(LAST_KEY);
}

export async function connect(name: string, opts: { silent?: boolean } = {}): Promise<string | null> {
  await initWallets();
  const wallet = registry.find((w) => w.name === name);
  if (!wallet) {
    set({ status: "error", error: `${name} is not available in this browser.` });
    return null;
  }
  set({ status: "connecting", error: null });
  try {
    const feature = (wallet.features as Record<string, { connect: (i?: { silent?: boolean }) => Promise<{ accounts: readonly WalletAccount[] }> }>)[
      "standard:connect"
    ];
    const { accounts } = await feature.connect(opts.silent ? { silent: true } : undefined);
    const account = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
    if (!account) {
      set({ status: opts.silent ? "idle" : "error", error: opts.silent ? null : "The wallet returned no account." });
      return null;
    }
    current = { wallet, account };
    watch(wallet);
    safeSet(LAST_KEY, wallet.name);
    if (!external) set({ status: "connected", name: wallet.name, icon: wallet.icon, address: account.address, error: null });
    return account.address;
  } catch (e) {
    if (opts.silent) {
      set({ status: "idle" });
      return null;
    }
    set({ status: "error", error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

function watch(wallet: Wallet) {
  offChange?.();
  const events = (wallet.features as Record<string, { on?: (ev: "change", cb: (p: { accounts?: readonly WalletAccount[] }) => void) => () => void }>)[
    "standard:events"
  ];
  offChange =
    events?.on?.("change", ({ accounts }) => {
      if (!accounts || !current || current.wallet !== wallet) return;
      const next = accounts[0];
      if (!next) return void disconnect();
      current = { wallet, account: next };
      if (!external) set({ address: next.address });
    }) ?? null;
}

export async function disconnect(): Promise<void> {
  if (external) {
    const ext = external;
    external = null;
    await Promise.resolve(ext.disconnect?.()).catch(() => undefined);
    attachExternalWallet(null);
    if (current) return;
  }
  const w = current?.wallet;
  current = null;
  offChange?.();
  offChange = null;
  safeDel(LAST_KEY);
  set({ status: "idle", name: null, icon: null, address: null, error: null });
  const feature = (w?.features as Record<string, { disconnect?: () => Promise<void> }> | undefined)?.["standard:disconnect"];
  await feature?.disconnect?.().catch(() => undefined);
}

/**
 * Ask the connected wallet to sign one transaction. Returns the signed wire
 * bytes. Throws if no wallet is connected or the wallet cannot sign.
 */
export async function signTransaction(tx: Uint8Array): Promise<Uint8Array> {
  if (external) return external.signTransaction(tx);
  if (!current) throw new Error("Wallet not connected.");
  const f = current.wallet.features as Record<string, { signTransaction?: (...i: unknown[]) => Promise<readonly { signedTransaction: Uint8Array }[]> }>;
  const sign = f["solana:signTransaction"]?.signTransaction;
  if (!sign) throw new Error(`${current.wallet.name} cannot sign transactions for Brace to relay.`);
  const [out] = await sign({ account: current.account, transaction: tx, chain: CHAIN });
  if (!out) throw new Error("The wallet returned no signed transaction.");
  return out.signedTransaction;
}

/** Fallback for wallets that only sign-and-send: returns the base58 signature bytes. */
export async function signAndSendTransaction(tx: Uint8Array): Promise<Uint8Array> {
  if (external?.signAndSendTransaction) return external.signAndSendTransaction(tx);
  if (!current) throw new Error("Wallet not connected.");
  const f = current.wallet.features as Record<string, { signAndSendTransaction?: (...i: unknown[]) => Promise<readonly { signature: Uint8Array }[]> }>;
  const send = f["solana:signAndSendTransaction"]?.signAndSendTransaction;
  if (!send) throw new Error(`${current.wallet.name} cannot send transactions.`);
  const [out] = await send({ account: current.account, transaction: tx, chain: CHAIN });
  if (!out) throw new Error("The wallet returned no signature.");
  return out.signature;
}

export function canSignCurrent(): { sign: boolean; signAndSend: boolean } {
  if (external) return { sign: true, signAndSend: !!external.signAndSendTransaction };
  const f = (current?.wallet.features ?? {}) as Record<string, unknown>;
  return { sign: "solana:signTransaction" in f, signAndSend: "solana:signAndSendTransaction" in f };
}

function subscribe(l: () => void) {
  listeners.add(l);
  void initWallets();
  return () => listeners.delete(l);
}
const getSnapshot = () => state;
const SERVER: WalletState = { ...state };
const getServerSnapshot = () => SERVER;

export function useWallet(): WalletState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

function safeGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function safeSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
}
function safeDel(k: string) {
  try {
    localStorage.removeItem(k);
  } catch {
    /* private mode */
  }
}
