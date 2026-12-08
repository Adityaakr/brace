"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Component, useEffect, useState, type ReactNode } from "react";
import { privyAppId, privyClientId } from "@/lib/auth/config";
import { hasSessionHint, onLoadRequest, publishAuth, useAuth } from "@/lib/auth/store";
import { attachExternalWallet, useWallet } from "@/lib/wallet/store";
import { rememberBook } from "../shell/SideNav";

// The SDK loads as its own chunk, only when needed.
const PrivyBridge = dynamic(() => import("./PrivyBridge"), { ssr: false });

/** A failure inside Privy's SDK takes down email sign-in, never the page: wallets keep working. */
class PrivyBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    const raw = e instanceof Error ? e.message : String(e);
    attachExternalWallet(null);
    // The email session is gone with the SDK: say so everywhere, so nothing waits on it.
    publishAuth({ phase: "ready", authenticated: false, user: null, wallets: [], active: null, creatingWallet: false, error: `Email sign-in stopped working (${raw.slice(0, 120)}). Reload the page to try again; browser wallets still connect.` });
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
// The connect modal loads the first time someone opens it.
const ConnectModal = dynamic(() => import("./ConnectModal"), { ssr: false });

function idle(cb: () => void) {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(cb, { timeout: 2500 });
  else setTimeout(cb, 1200);
}

/**
 * Mounts Privy on demand: when the visitor opens the connect modal, or at
 * idle time when this device already has a session (so a returning trader is
 * signed in without a click). Pages that are only read never download the
 * SDK. Also the one place that saves the active signer as this device's
 * account (the `brace_book` cookie server pages render as "yours"), so the
 * portfolio always reads the wallet that signs.
 */
export function AuthIsland() {
  const appId = privyAppId();
  const [load, setLoad] = useState(false);
  const [modalUsed, setModalUsed] = useState(false);
  const auth = useAuth();
  const wallet = useWallet();
  const router = useRouter();

  useEffect(() => {
    if (!appId) return;
    const off = onLoadRequest(() => setLoad(true));
    if (hasSessionHint()) {
      publishAuth({ phase: "loading" });
      idle(() => setLoad(true));
    }
    return () => {
      off();
    };
  }, [appId]);

  useEffect(() => {
    // Mount the modal on first open and keep it mounted, so closing animates and reopening is instant.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (auth.modal) setModalUsed(true);
  }, [auth.modal]);

  // The active signer is this device's account: server pages render it as yours.
  const signer = wallet.status === "connected" ? wallet.address : null;
  useEffect(() => {
    if (signer && rememberBook(signer)) router.refresh();
  }, [signer, router]);

  // The bridge saved or cleared the book: re-render server pages with it.
  useEffect(() => {
    const onRefresh = () => router.refresh();
    window.addEventListener("brace:refresh", onRefresh);
    return () => window.removeEventListener("brace:refresh", onRefresh);
  }, [router]);

  return (
    <>
      {appId && load ? (
        <PrivyBoundary>
          <PrivyBridge appId={appId} clientId={privyClientId()} />
        </PrivyBoundary>
      ) : null}
      {modalUsed ? <ConnectModal /> : null}
    </>
  );
}
