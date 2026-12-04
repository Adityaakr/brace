"use client";

/**
 * Sign-in state as a tiny external store, like lib/wallet/store.ts.
 *
 * Privy's SDK is large (hundreds of KB with its wallet connectors), so it is
 * never part of a page's first load. The store is: the header's Sign in
 * button and every "Sign in to trade" call to action read it; the Privy
 * island (app/_components/auth/AuthIsland.tsx) mounts the SDK only when the
 * visitor asks to sign in or already has a session on this device, and then
 * publishes the user, the wallets and the actions here. Components never
 * import Privy.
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
  /** What the account menu shows: the email, the X handle, the Google email or the wallet. */
  label: string;
  method: "email" | "google" | "twitter" | "wallet" | "other";
}

export interface AuthState {
  /** False when NEXT_PUBLIC_PRIVY_APP_ID is not set: sign-in is off and pages stay read-only. */
  configured: boolean;
  /** idle: SDK not loaded · loading: SDK loading or restoring a session · ready: SDK answered. */
  phase: "idle" | "loading" | "ready";
  authenticated: boolean;
  user: AuthUser | null;
  wallets: AuthWallet[];
  /** The wallet that signs: the embedded one by default, or the one the trader picked. */
  active: string | null;
  error: string | null;
}

export interface AuthActions {
  login(): void;
  logout(): Promise<void>;
  exportWallet(address: string): Promise<void>;
  linkWallet(): void;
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
  error: null,
};
const listeners = new Set<() => void>();
let actions: AuthActions | null = null;
let wantLogin = false;
const loadRequests = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

/** The Privy bridge publishes here. */
export function publishAuth(patch: Partial<AuthState>): void {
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

/** The bridge registers its actions once the SDK is ready; a pending "Sign in" fires then. */
export function registerAuthActions(a: AuthActions | null): void {
  actions = a;
  if (a && wantLogin) {
    wantLogin = false;
    a.login();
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

/** Open the sign-in flow, loading the SDK first when needed. */
export function signIn(): void {
  if (!state.configured) {
    publishAuth({ error: "Sign-in is not configured on this deployment (NEXT_PUBLIC_PRIVY_APP_ID)." });
    return;
  }
  if (actions) return actions.login();
  wantLogin = true;
  if (state.phase === "idle") publishAuth({ phase: "loading" });
  for (const cb of loadRequests) cb();
}

export async function signOut(): Promise<void> {
  await actions?.logout();
}
export async function exportWallet(address: string): Promise<void> {
  await actions?.exportWallet(address);
}
export function linkWallet(): void {
  actions?.linkWallet();
}
export async function createWallet(): Promise<void> {
  await actions?.createWallet();
}
export async function fundWallet(address: string): Promise<void> {
  await actions?.fund(address);
}

/** Pick which of the user's wallets signs. Remembered on this device. */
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
