"use client";

/**
 * Sign-in state as a tiny external store, like lib/wallet/store.ts.
 *
 * Privy's SDK is large, so it is never part of a page's first load. Every
 * "Sign in" opens Brace's own connect modal (app/_components/auth/
 * ConnectModal.tsx): email sign-in through Privy (a one-time code, then an
 * embedded Solana wallet), or Phantom, Solflare and other browser wallets
 * connected directly. The Privy island (app/_components/auth/AuthIsland.tsx)
 * mounts the SDK when the modal opens or when this device already has a
 * session, and publishes the user, the wallets and the actions here.
 * Components never import Privy.
 */
import { useSyncExternalStore } from "react";
import { privyAppId } from "./config";

export interface AuthWallet {
  address: string;
  name: string;
  icon: string;
  kind: "embedded" | "linked";
}

export interface AuthUser {
  id: string;
  /** What the account menu shows: the email, or the wallet for wallet-only Privy users. */
  label: string;
  method: "email" | "google" | "twitter" | "wallet" | "other";
}

/** Where the headless email sign-in stands (mirrors Privy's OTP flow). */
export type EmailStep = "idle" | "sending" | "code" | "verifying" | "done";

export interface AuthState {
  /** False when NEXT_PUBLIC_PRIVY_APP_ID is not set: email sign-in is off; wallets still connect. */
  configured: boolean;
  /** idle: SDK not loaded · loading: SDK loading or restoring a session · ready: SDK answered. */
  phase: "idle" | "loading" | "ready";
  authenticated: boolean;
  user: AuthUser | null;
  wallets: AuthWallet[];
  /** The embedded wallet that signs when the trader picks it. */
  active: string | null;
  /** The embedded wallet is being created for a new email account. */
  creatingWallet: boolean;
  /** The connect modal: closed, or open on a view. */
  modal: null | "all" | "wallets";
  error: string | null;
}

export interface AuthActions {
  /** Send a one-time code to `email`. */
  sendEmailCode(email: string): Promise<void>;
  /** Finish email sign-in with the code. */
  verifyEmailCode(code: string): Promise<void>;
  logout(): Promise<void>;
  exportWallet(address: string): Promise<void>;
  createWallet(): Promise<void>;
  fund(address: string): Promise<void>;
}

const SESSION_HINT = "brace.auth";
const ACTIVE_KEY = "brace.auth.active";

let state: AuthState = {
  configured: Boolean(privyAppId()),
  phase: "idle",
  authenticated: false,
  user: null,
  wallets: [],
  active: null,
  creatingWallet: false,
  modal: null,
  error: null,
};
const listeners = new Set<() => void>();
let actions: AuthActions | null = null;
let waiting: ((a: AuthActions) => void)[] = [];
const loadRequests = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The Privy bridge publishes here. A patch that changes nothing is dropped, so effects that publish on every render cannot loop. */
export function publishAuth(patch: Partial<AuthState>): void {
  if ((Object.keys(patch) as (keyof AuthState)[]).every((k) => same(state[k], patch[k]))) return;
  state = { ...state, ...patch };
  if (patch.authenticated !== undefined) {
    try {
      if (patch.authenticated) localStorage.setItem(SESSION_HINT, "1");
      else localStorage.removeItem(SESSION_HINT);
    } catch {
      /* private mode */
    }
  }
  emit();
}

/** The bridge registers its actions once the SDK is ready. */
export function registerAuthActions(a: AuthActions | null): void {
  actions = a;
  if (a) {
    const w = waiting;
    waiting = [];
    for (const cb of w) cb(a);
  }
}

/** The island listens for this to mount the SDK on demand. */
export function onLoadRequest(cb: () => void): () => void {
  loadRequests.add(cb);
  return () => loadRequests.delete(cb);
}

/** True when this device signed in before, so the island restores the session at idle time. */
export function hasSessionHint(): boolean {
  try {
    return localStorage.getItem(SESSION_HINT) === "1" || localStorage.getItem("privy:token") !== null;
  } catch {
    return false;
  }
}

/** Start loading the Privy SDK (no-op without an app id or once loaded). */
export function loadAuth(): void {
  if (!state.configured || actions) return;
  if (state.phase === "idle") publishAuth({ phase: "loading" });
  for (const cb of loadRequests) cb();
}

/** The registered actions, once the SDK is up (loads it if needed). Rejects after 20 s. */
function whenReady(): Promise<AuthActions> {
  if (actions) return Promise.resolve(actions);
  if (!state.configured) return Promise.reject(new Error("Email sign-in is not configured on this deployment."));
  loadAuth();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      waiting = waiting.filter((x) => x !== done);
      reject(new Error("Sign-in took too long to load. Check the connection and try again."));
    }, 20_000);
    const done = (a: AuthActions) => {
      clearTimeout(t);
      resolve(a);
    };
    waiting.push(done);
  });
}

/** Open Brace's connect modal: email and wallets ("all"), or wallets only. */
export function signIn(view: "all" | "wallets" = "all"): void {
  loadAuth();
  publishAuth({ modal: view, error: null });
}

export function closeConnect(): void {
  publishAuth({ modal: null });
}

export async function sendEmailCode(email: string): Promise<void> {
  await (await whenReady()).sendEmailCode(email);
}
export async function verifyEmailCode(code: string): Promise<void> {
  await (await whenReady()).verifyEmailCode(code);
}
export async function signOut(): Promise<void> {
  await actions?.logout();
}
export async function exportWallet(address: string): Promise<void> {
  await actions?.exportWallet(address);
}
export async function createWallet(): Promise<void> {
  await actions?.createWallet();
}
/** Make the email account's Brace wallet again, after an attempt failed. Shows progress and the error, if any. */
export async function retryCreateWallet(): Promise<void> {
  if (!actions || state.creatingWallet) return;
  publishAuth({ error: null, creatingWallet: true });
  try {
    await actions.createWallet();
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    // "already has" means a wallet exists after all: Privy lists it next.
    if (!/already/i.test(raw)) publishAuth({ error: `Could not create your Brace wallet: ${raw.slice(0, 120)}` });
  } finally {
    publishAuth({ creatingWallet: false });
  }
}
export async function fundWallet(address: string): Promise<void> {
  await actions?.fund(address);
}

/** Pick which of the user's embedded wallets signs. Remembered on this device. */
export function selectWallet(address: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, address);
  } catch {
    /* private mode */
  }
  publishAuth({ active: address });
}
export function preferredWallet(wallets: AuthWallet[]): string | null {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(ACTIVE_KEY);
  } catch {
    /* private mode */
  }
  if (saved && wallets.some((w) => w.address === saved)) return saved;
  return (wallets.find((w) => w.kind === "embedded") ?? wallets[0])?.address ?? null;
}

/** Current state, outside React. */
export function authSnapshot(): AuthState {
  return state;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
const getSnapshot = () => state;
const SERVER: AuthState = { ...state };
const getServerSnapshot = () => SERVER;

export function useAuth(): AuthState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
