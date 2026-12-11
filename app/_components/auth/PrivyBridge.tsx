"use client";

/**
 * The only module that imports Privy. Loaded on demand by AuthIsland, so the
 * SDK never sits on a page's first load. It renders no UI of its own besides
 * Privy's signing confirmations: Brace's connect modal drives email sign-in
 * headlessly (a one-time code), this bridge publishes the session to
 * lib/auth/store, and attaches the embedded Solana wallet as a signer in
 * lib/wallet/store, where every Brace transaction is signed.
 *
 * Every email account gets a Privy embedded Solana wallet on first sign-in.
 * Its key lives in Privy's isolated iframe; Brace never sees it, and the
 * trader approves every transaction in Privy's confirmation screen.
 * Phantom, Solflare and other wallets do not go through Privy: they connect
 * directly (lib/wallet/store.ts), because Solana wallet sign-in is off in the
 * Brace Markets Privy app.
 */
import { PrivyProvider, useLoginWithEmail, usePrivy, type User } from "@privy-io/react-auth";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { useCreateWallet, useExportWallet, useSignTransaction, useWallets } from "@privy-io/react-auth/solana";
import { useEffect, useMemo, useRef, useState } from "react";
import { LOGIN_METHODS } from "@/lib/auth/config";
import { withPrivyAbove } from "@/lib/auth/privy-layer";
import { preferredWallet, publishAuth, registerAuthActions, useAuth, type AuthUser, type AuthWallet } from "@/lib/auth/store";
import { privyChain } from "@/lib/wallet/network";
import { attachExternalWallet } from "@/lib/wallet/store";
import { BRAND_NAME } from "../../_lib/brand";
import { currentTheme } from "../../_lib/theme";
import { HEADLINE } from "../../_lib/headline";

/**
 * Privy's own screens (signing confirmations) take the page's theme and accent. They are read once,
 * when Privy first loads: re-configuring a live PrivyProvider would reset its session.
 */
function themeAccent(): `#${string}` {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? (v as `#${string}`) : "#9945ff";
}

/**
 * Privy's signing screen reads the chain it signs for (fee and balance display) and throws
 * without an RPC for it. It runs in the browser, so it gets the public cluster endpoints:
 * the private SOLANA_RPC_URL stays on the server, which builds, simulates and relays.
 */
function publicRpcs() {
  const rpc = (http: string, ws: string, blockExplorerUrl: string) => ({
    rpc: createSolanaRpc(http),
    rpcSubscriptions: createSolanaRpcSubscriptions(ws),
    blockExplorerUrl,
  });
  return {
    "solana:mainnet": rpc("https://api.mainnet-beta.solana.com", "wss://api.mainnet-beta.solana.com", "https://solscan.io"),
    "solana:devnet": rpc("https://api.devnet.solana.com", "wss://api.devnet.solana.com", "https://explorer.solana.com/?cluster=devnet"),
  };
}

export default function PrivyBridge({ appId, clientId }: { appId: string; clientId?: string | null }) {
  const [accent] = useState(themeAccent);
  const [theme] = useState(currentTheme);
  const [rpcs] = useState(publicRpcs);
  return (
    <PrivyProvider
      appId={appId}
      {...(clientId ? { clientId } : {})}
      config={{
        loginMethods: [...LOGIN_METHODS],
        appearance: {
          theme,
          accentColor: accent,
          logo: theme === "light" ? "/brand/logo-light.png" : "/brand/logo-dark.png",
          landingHeader: `Sign in to ${BRAND_NAME}`,
          loginMessage: HEADLINE,
          walletChainType: "solana-only",
        },
        solana: { rpcs },
        embeddedWallets: {
          solana: { createOnLogin: "all-users" },
          ethereum: { createOnLogin: "off" },
          showWalletUIs: true,
        },
      }}
    >
      <Bridge />
    </PrivyProvider>
  );
}

function userOf(u: User | null): AuthUser | null {
  if (!u) return null;
  if (u.email?.address) return { id: u.id, label: u.email.address, method: "email" };
  if (u.google?.email) return { id: u.id, label: u.google.email, method: "google" };
  if (u.twitter?.username) return { id: u.id, label: `@${u.twitter.username}`, method: "twitter" };
  if (u.wallet?.address) return { id: u.id, label: `${u.wallet.address.slice(0, 4)}…${u.wallet.address.slice(-4)}`, method: "wallet" };
  return { id: u.id, label: "Signed in", method: "other" };
}

function embeddedAddresses(u: User | null): Set<string> {
  const out = new Set<string>();
  for (const a of u?.linkedAccounts ?? []) {
    if (a.type === "wallet" && a.walletClientType === "privy" && a.chainType === "solana") out.add(a.address);
  }
  return out;
}

/** Privy's errors carry a machine code; turn the common ones into a sentence. */
function emailError(e: unknown, step: "send" | "verify"): Error {
  const raw = e instanceof Error ? e.message : String(e);
  if (/invalid.*(code|otp)|incorrect|wrong code/i.test(raw)) return new Error("That code is not right. Check the latest email and try again.");
  if (/expired/i.test(raw)) return new Error("That code expired. Send a new one.");
  if (/too many|rate/i.test(raw)) return new Error("Too many tries. Wait a minute, then send a new code.");
  if (/invalid.*email|email.*invalid/i.test(raw)) return new Error("That email address does not look right.");
  if (/network|fetch|failed to fetch/i.test(raw)) return new Error("You look offline. Check the connection and try again.");
  return new Error(step === "send" ? `Could not send the code: ${raw.slice(0, 120)}` : `Could not sign in: ${raw.slice(0, 120)}`);
}

function Bridge() {
  const { ready, authenticated, user, logout } = usePrivy();
  const { ready: walletsReady, wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  const { exportWallet } = useExportWallet();
  const { createWallet } = useCreateWallet();
  const { sendCode, loginWithCode } = useLoginWithEmail();
  const { active } = useAuth();

  const embedded = useMemo(() => embeddedAddresses(user), [user]);
  // Only embedded wallets sign through Privy; browser wallets sign through Wallet Standard.
  // Privy hands back new arrays on renders where nothing changed: key the list on its content
  // so the effects below run only when a wallet actually comes or goes.
  const listKey = wallets
    .filter((w) => embedded.has(w.address) || w.standardWallet.name === "Privy")
    .map((w) => `${w.address}|${w.standardWallet.icon}`)
    .join(",");
  const list: AuthWallet[] = useMemo(
    () =>
      listKey
        ? listKey.split(",").map((e) => {
            const [address, icon] = e.split("|");
            return { address, name: "Brace wallet", icon, kind: "embedded" as const };
          })
        : [],
    [listKey],
  );
  // The latest wallet objects, read when signing (not a reason to re-attach the signer).
  const walletsRef = useRef(wallets);
  useEffect(() => {
    walletsRef.current = wallets;
  }, [wallets]);

  // Session and wallets → the store.
  useEffect(() => {
    if (!ready) return;
    const signedIn = authenticated && Boolean(user);
    const pick = signedIn ? preferredWallet(list) : null;
    publishAuth({
      phase: !signedIn || walletsReady ? "ready" : "loading",
      authenticated: signedIn,
      user: signedIn ? userOf(user) : null,
      wallets: signedIn ? list : [],
      active: signedIn ? (active && list.some((w) => w.address === active) ? active : pick) : null,
      // Signed in, an error (a failed wallet creation) stays until it is resolved or retried,
      // so a session refresh never hides "Try again".
      ...(signedIn ? {} : { error: null }),
    });
  }, [ready, authenticated, user, list, walletsReady, active]);

  // A signed-in account with no embedded wallet yet (created on first sign-in; this covers a
  // sign-in where Privy's automatic creation did not run): create it once.
  // One automatic attempt per account: after a failure the trader retries ("Try again",
  // retryCreateWallet), so a wallet that cannot be created is never asked for in a loop.
  const creating = useRef(false);
  const userId = user?.id ?? null;
  useEffect(() => {
    creating.current = false; // another account gets its own attempt
  }, [userId]);
  // Privy returns a new createWallet on every render: read it through a ref, so a render never
  // restarts the timer below.
  const createRef = useRef(createWallet);
  useEffect(() => {
    createRef.current = createWallet;
  }, [createWallet]);
  const needsWallet = ready && authenticated && walletsReady && !list.length;
  useEffect(() => {
    if (!needsWallet || creating.current) return;
    publishAuth({ creatingWallet: true });
    let fired = false;
    // Give Privy's own create-on-login a head start, so the two never race.
    const t = setTimeout(() => {
      fired = true;
      creating.current = true;
      createRef
        .current()
        .catch((e: unknown) => {
          const raw = e instanceof Error ? e.message : String(e);
          // "already has" means create-on-login finished first: not a failure.
          if (!/already/i.test(raw)) publishAuth({ error: `Could not create your Brace wallet: ${raw.slice(0, 120)}` });
        })
        .finally(() => publishAuth({ creatingWallet: false }));
    }, 4_000);
    return () => {
      clearTimeout(t);
      if (!fired) publishAuth({ creatingWallet: false });
    };
  }, [needsWallet]);
  useEffect(() => {
    if (list.length) publishAuth({ creatingWallet: false, error: null });
  }, [list.length]);

  // The chosen embedded wallet is a signer in the wallet store.
  useEffect(() => {
    if (!ready) return;
    const w = authenticated ? walletsRef.current.find((x) => x.address === active && list.some((l) => l.address === x.address)) : undefined;
    if (w) {
      const chain = privyChain();
      attachExternalWallet({
        name: "Brace wallet",
        icon: w.standardWallet.icon,
        address: w.address,
        signTransaction: async (tx) => {
          const wallet = walletsRef.current.find((x) => x.address === w.address) ?? w;
          // Privy shows its confirmation, then a "signed" screen; the signature comes back when
          // the trader closes that screen, so it says what closing it does.
          const uiOptions = {
            description: "Brace built and simulated this transaction. Approve to sign it with your Brace wallet.",
            buttonText: "Approve",
            successHeader: "Signed",
            successDescription: "Close this and Brace sends it to Solana.",
            isCancellable: true,
          };
          return (await withPrivyAbove(() => signTransaction({ transaction: tx, wallet, chain, options: { uiOptions } }))).signedTransaction;
        },
        disconnect: () => logout(),
      });
    } else {
      attachExternalWallet(null);
    }
  }, [ready, authenticated, list, active, signTransaction, logout]);

  // Actions, once the SDK is ready.
  useEffect(() => {
    if (!ready) return;
    registerAuthActions({
      sendEmailCode: async (email) => {
        try {
          await sendCode({ email });
        } catch (e) {
          throw emailError(e, "send");
        }
      },
      verifyEmailCode: async (code) => {
        try {
          await loginWithCode({ code });
        } catch (e) {
          throw emailError(e, "verify");
        }
      },
      logout: async () => {
        await logout();
        attachExternalWallet(null);
      },
      exportWallet: (address) => exportWallet({ address }),
      createWallet: async () => {
        await createWallet();
      },
      // The Brace Markets Privy app has no on-ramp: the deposit dialog shows the address to send to instead.
      fund: async () => undefined,
    });
    return () => registerAuthActions(null);
  }, [ready, sendCode, loginWithCode, logout, exportWallet, createWallet]);

  return null;
}
