"use client";

/**
 * Wallet connection as a tiny external store (no React provider, no
 * wallet-adapter UI kit). It holds the two kinds of signer Brace supports and
 * says which one is active:
 *
 * - **browser**: a Wallet Standard wallet in this browser (Phantom,
 *   Solflare, Backpack, or any other compliant Solana wallet), connected
 *   directly. Discovery is imported lazily on first use so pages that never
 *   touch a wallet ship none of it.
 * - **embedded**: the Privy embedded Solana wallet of a trader who signed in
 *   with email. The auth layer attaches it with `attachExternalWallet`; the
 *   Privy SDK stays in its own lazy chunk and this store only holds callbacks.
 *
 * When both exist, the one the trader last chose signs (connecting a browser
 * wallet chooses it; the account menu switches back). Every Brace
 * transaction goes through `lib/wallet/signer.ts`, which calls
 * `signTransaction` here: one signer path for the whole app.
 *
 * Components read it with `useWallet()`; it survives client navigations
 * because it lives at module scope.
 */
import { track } from "@/lib/stats/client";
import { useSyncExternalStore } from "react";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { braceNetwork } from "./network";
import { signerError } from "./errors";

const LAST_KEY = "brace.wallet.last";
const PREFER_KEY = "brace.wallet.prefer";

export type SignerKind = "embedded" | "browser";

export interface WalletInfo {
  name: string;
  icon: string;
  /** True when it can sign a transaction we relay (preferred path). */
  canSign: boolean;
  /** True when it can only sign-and-send. */
  canSignAndSend: boolean;
}

/** One wallet that can sign, as the account menu lists it. */
export interface SignerSource {
  kind: SignerKind;
  address: string;
  name: string;
  icon: string | null;
}

export interface WalletState {
  ready: boolean;
  wallets: WalletInfo[];
  status: "idle" | "connecting" | "connected" | "error";
  /** Active signer's wallet name. */
  name: string | null;
  icon: string | null;
  /** Active signer's address (base58): the account every Brace transaction is signed by. */
  address: string | null;
  /** Which kind of wallet is the active signer. */
  kind: SignerKind | null;
  /** The signed-in trader's embedded wallet, when attached. */
  embedded: SignerSource | null;
  /** The browser wallet connected directly, when connected. */
  browser: SignerSource | null;
  /** The wallet being connected right now (for per-wallet spinners). */
  connecting: string | null;
  error: string | null;
}

let state: WalletState = {
  ready: false,
  wallets: [],
  status: "idle",
  name: null,
  icon: null,
  address: null,
  kind: null,
  embedded: null,
  browser: null,
  connecting: null,
  error: null,
};
const listeners = new Set<() => void>();
let registry: Wallet[] = [];
let current: { wallet: Wallet; account: WalletAccount } | null = null;
let init: Promise<void> | null = null;
let offChange: (() => void) | null = null;
let preferBrowser = safeGet(PREFER_KEY) === "browser";

/**
 * A signer that lives outside Wallet Standard: Privy's embedded Solana wallet.
 * While attached it signs whenever it is the active signer.
 */
export interface ExternalWallet {
  /** Label shown in the account menu, e.g. "Brace wallet". */
  name: string;
  icon?: string;
  address: string;
  /** Sign one serialized transaction; return the signed wire bytes. */
  signTransaction(tx: Uint8Array): Promise<Uint8Array>;
  /** Optional: sign and broadcast; return the signature bytes. */
  signAndSendTransaction?(tx: Uint8Array): Promise<Uint8Array>;
  /** Called when the trader signs out from Brace's menu. */
  disconnect?(): Promise<void> | void;
}
let external: ExternalWallet | null = null;

function activeKind(): SignerKind | null {
  if (current && (preferBrowser || !external)) return "browser";
  if (external) return "embedded";
  return null;
}

/** Recompute the active signer and tell subscribers. */
function publish(patch: Partial<WalletState> = {}) {
  const kind = activeKind();
  const embedded: SignerSource | null = external ? { kind: "embedded", address: external.address, name: external.name, icon: external.icon ?? null } : null;
  const browser: SignerSource | null = current ? { kind: "browser", address: current.account.address, name: current.wallet.name, icon: current.wallet.icon } : null;
  const active = kind === "embedded" ? embedded : kind === "browser" ? browser : null;
  const status = patch.status ?? (active ? "connected" : state.status === "connecting" ? "connecting" : state.status === "error" ? "error" : "idle");
  const next = { ...patch, status, kind, embedded, browser, name: active?.name ?? null, icon: active?.icon ?? null, address: active?.address ?? null };
  // Nothing changed: no update, so a caller that publishes on every render cannot loop.
  if ((Object.keys(next) as (keyof WalletState)[]).every((k) => JSON.stringify(state[k]) === JSON.stringify(next[k]))) return;
  set(next);
}

/** Attach (or with null, detach) the signed-in trader's embedded wallet. */
export function attachExternalWallet(w: ExternalWallet | null): void {
  if (!w && !external) return;
  if (w && external && w.address === external.address && w.name === external.name && w.signTransaction === external.signTransaction) return;
  const isNew = !!w && w.address !== external?.address;
  external = w;
  publish({ error: null });
  if (isNew) track("signin", { source: "email" }, w.address);
}

/** Choose which connected wallet signs. */
export function selectSigner(kind: SignerKind): void {
  preferBrowser = kind === "browser";
  safeSet(PREFER_KEY, kind);
  publish();
}

function set(patch: Partial<WalletState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function isSolana(w: Wallet): boolean {
  const f = w.features as Record<string, unknown>;
  // Privy registers its embedded wallet as a Wallet Standard wallet too; that one is reached through the auth layer.
  if (/^privy/i.test(w.name)) return false;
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
  if (init) return init;
  init = (async () => {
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
  })();
  // Reconnect only after discovery has settled: connect() awaits `init`, so awaiting the
  // reconnect inside it would deadlock whenever the wallet was injected before discovery
  // started (Phantom and Solflare usually are), leaving a returning trader "View only".
  void init.then(() => reconnectLast());
  return init;
}

let reconnecting = false;
/**
 * Silent reconnect to the last wallet used here, if it is installed and still
 * trusts Brace. Runs at discovery and again whenever a wallet registers late
 * (Phantom and Solflare inject after page scripts), at most once at a time.
 */
async function reconnectLast(): Promise<void> {
  if (reconnecting || current) return;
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

/**
 * Connect a browser wallet by name. A trader's own connect (not `silent`)
 * also makes it the active signer.
 */
export async function connect(name: string, opts: { silent?: boolean } = {}): Promise<string | null> {
  await initWallets();
  const wallet = registry.find((w) => w.name === name);
  if (!wallet) {
    if (!opts.silent) publish({ status: activeKind() ? "connected" : "error", error: `${name} is not available in this browser.` });
    return null;
  }
  // Keep an active signer "connected" while another wallet connects; the per-wallet spinner reads `connecting`.
  if (!opts.silent) set({ status: state.address ? state.status : "connecting", connecting: name, error: null });
  try {
    const feature = (wallet.features as Record<string, { connect: (i?: { silent?: boolean }) => Promise<{ accounts: readonly WalletAccount[] }> }>)[
      "standard:connect"
    ];
    // A wallet that never answers must not leave every wallet button disabled.
    const { accounts } = await withConnectTimeout(feature.connect(opts.silent ? { silent: true } : undefined), name, opts.silent);
    const account = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
    if (!account) {
      if (opts.silent) publish({ connecting: null });
      else publish({ status: activeKind() ? "connected" : "error", connecting: null, error: "The wallet returned no account." });
      return null;
    }
    current = { wallet, account };
    watch(wallet);
    safeSet(LAST_KEY, wallet.name);
    if (!opts.silent) {
      preferBrowser = true;
      safeSet(PREFER_KEY, "browser");
    }
    publish({ status: "connected", connecting: null, error: null });
    track("wallet_connect", { source: opts.silent ? "reconnect" : "click", kind: wallet.name.slice(0, 24) }, account.address);
    return account.address;
  } catch (e) {
    if (opts.silent) {
      publish({ connecting: null });
      return null;
    }
    publish({ status: activeKind() ? "connected" : "error", connecting: null, error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

/** How long a wallet may take to answer a connect: a person approving it, or a silent check. */
const CONNECT_TIMEOUT_MS = 120_000;
const SILENT_TIMEOUT_MS = 10_000;

function withConnectTimeout<T>(p: Promise<T>, name: string, silent?: boolean): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () => reject(signerError("timeout", `${name} did not answer. Open it, then choose it again.`)),
      silent ? SILENT_TIMEOUT_MS : CONNECT_TIMEOUT_MS,
    );
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function watch(wallet: Wallet) {
  offChange?.();
  const events = (wallet.features as Record<string, { on?: (ev: "change", cb: (p: { accounts?: readonly WalletAccount[] }) => void) => () => void }>)[
    "standard:events"
  ];
  offChange =
    events?.on?.("change", ({ accounts }) => {
      if (!accounts || !current || current.wallet !== wallet) return;
      // The trader switched accounts inside the wallet: follow it.
      const next = accounts[0];
      if (!next) return void disconnectBrowser();
      current = { wallet, account: next };
      publish();
    }) ?? null;
}

/** Disconnect the browser wallet only (an email session, if any, stays signed in). */
export async function disconnectBrowser(): Promise<void> {
  const w = current?.wallet;
  current = null;
  offChange?.();
  offChange = null;
  safeDel(LAST_KEY);
  preferBrowser = false;
  safeDel(PREFER_KEY);
  publish({ status: external ? "connected" : "idle", connecting: null, error: null });
  const feature = (w?.features as Record<string, { disconnect?: () => Promise<void> }> | undefined)?.["standard:disconnect"];
  await feature?.disconnect?.().catch(() => undefined);
}

/** Sign out of everything: the email session (if any) and the browser wallet. */
export async function disconnect(): Promise<void> {
  if (external) {
    const ext = external;
    external = null;
    // Publish now: until Privy's logout resolves, nothing may still look like it signs for this wallet.
    publish();
    await Promise.resolve(ext.disconnect?.()).catch(() => undefined);
  }
  await disconnectBrowser();
}

/** The address that signs right now (what `signTransaction` would use). */
function signingAddress(): string | null {
  const kind = activeKind();
  return kind === "embedded" ? (external?.address ?? null) : kind === "browser" ? (current?.account.address ?? null) : null;
}

/** Refuse when the signer changed since the caller's checks (a sign-out or switch in between). */
function expectSigner(expected: string | undefined): void {
  const now = signingAddress();
  if (!expected || now === expected) return;
  // Signed out in between: connect again. Switched in between: the checks were for another wallet.
  if (!now) throw signerError("no-wallet");
  throw signerError("wrong-wallet", "The signing wallet changed. Review again with the wallet you want to use.");
}

/** The chains the active signer says it supports (empty when unknown). */
export function activeChains(): readonly string[] {
  return activeKind() === "browser" && current ? current.account.chains : [];
}

/**
 * Ask the active signer to sign one transaction. Returns the signed wire
 * bytes. Throws if no wallet is connected or the wallet cannot sign.
 * App code calls `signWithBrace` in lib/wallet/signer.ts, which adds the
 * checks and the error wording; this is its last step.
 */
export async function signTransaction(tx: Uint8Array, expected?: string): Promise<Uint8Array> {
  expectSigner(expected);
  const kind = activeKind();
  if (kind === "embedded" && external) return external.signTransaction(tx);
  if (!current) throw new Error("Wallet not connected.");
  const f = current.wallet.features as Record<string, { signTransaction?: (...i: unknown[]) => Promise<readonly { signedTransaction: Uint8Array }[]> }>;
  const sign = f["solana:signTransaction"]?.signTransaction;
  if (!sign) throw new Error(`${current.wallet.name} cannot sign transactions for Brace to relay.`);
  const [out] = await sign({ account: current.account, transaction: tx, chain: braceNetwork().chain });
  if (!out) throw new Error("The wallet returned no signed transaction.");
  return out.signedTransaction;
}

/** Fallback for wallets that only sign-and-send: returns the signature bytes. */
export async function signAndSendTransaction(tx: Uint8Array, expected?: string): Promise<Uint8Array> {
  expectSigner(expected);
  const kind = activeKind();
  if (kind === "embedded" && external?.signAndSendTransaction) return external.signAndSendTransaction(tx);
  if (!current) throw new Error("Wallet not connected.");
  const f = current.wallet.features as Record<string, { signAndSendTransaction?: (...i: unknown[]) => Promise<readonly { signature: Uint8Array }[]> }>;
  const send = f["solana:signAndSendTransaction"]?.signAndSendTransaction;
  if (!send) throw new Error(`${current.wallet.name} cannot send transactions.`);
  const [out] = await send({ account: current.account, transaction: tx, chain: braceNetwork().chain });
  if (!out) throw new Error("The wallet returned no signature.");
  return out.signature;
}

export function canSignCurrent(): { sign: boolean; signAndSend: boolean } {
  const kind = activeKind();
  if (kind === "embedded" && external) return { sign: true, signAndSend: !!external.signAndSendTransaction };
  const f = (current?.wallet.features ?? {}) as Record<string, unknown>;
  return { sign: "solana:signTransaction" in f, signAndSend: "solana:signAndSendTransaction" in f };
}

/** Current state, outside React. */
export function walletSnapshot(): WalletState {
  return state;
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
    return typeof localStorage === "undefined" ? null : localStorage.getItem(k);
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
