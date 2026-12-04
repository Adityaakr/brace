"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { privyAppId, privyClientId } from "@/lib/auth/config";
import { hasSessionHint, onLoadRequest, publishAuth } from "@/lib/auth/store";

// The SDK and its wallet connectors load as their own chunk, only when needed.
const PrivyBridge = dynamic(() => import("./PrivyBridge"), { ssr: false });

function idle(cb: () => void) {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(cb, { timeout: 2500 });
  else setTimeout(cb, 1200);
}

/**
 * Mounts Privy on demand: when the visitor presses Sign in, or at idle time
 * when this device already has a session (so a returning trader is signed in
 * without a click). Pages that are only read never download the SDK.
 */
export function AuthIsland() {
  const appId = privyAppId();
  const [load, setLoad] = useState(false);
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

  // The bridge saved or cleared the book: re-render server pages with it.
  useEffect(() => {
    const onRefresh = () => router.refresh();
    window.addEventListener("brace:refresh", onRefresh);
    return () => window.removeEventListener("brace:refresh", onRefresh);
  }, [router]);

  if (!appId || !load) return null;
  return <PrivyBridge appId={appId} clientId={privyClientId()} />;
}
