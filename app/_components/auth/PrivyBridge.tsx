"use client";

/**
 * The only module that imports Privy. Loaded on demand by AuthIsland, so the
 * SDK never sits on a page's first load. It renders no UI of its own besides
 * Privy's modals: it publishes the session to lib/auth/store and attaches the
 * active wallet as the signer in lib/wallet/store, where the trade code
 * already calls signTransaction().
 *
 * Sign-in: email, Google, X, or a Solana wallet. Users without a wallet get a
 * Privy embedded Solana wallet on first sign-in; Phantom, Solflare and
 * Backpack can sign in or be linked. Brace never holds keys: the embedded
 * wallet's key lives in Privy's isolated iframe and every transaction is
 * approved by the user in Privy's confirmation screen.
 */
import { PrivyProvider, usePrivy, type User } from "@privy-io/react-auth";
import { toSolanaWalletConnectors, useCreateWallet, useExportWallet, useSignAndSendTransaction, useSignTransaction, useWallets } from "@privy-io/react-auth/solana";
import { useEffect, useMemo, useRef } from "react";
import { LOGIN_METHODS } from "@/lib/auth/config";
import { preferredWallet, publishAuth, registerAuthActions, useAuth, type AuthUser, type AuthWallet } from "@/lib/auth/store";
import { attachExternalWallet } from "@/lib/wallet/store";
import { BRAND_NAME } from "../../_lib/brand";
import { HEADLINE } from "../../_lib/headline";
import { forgetBook, rememberBook } from "../shell/SideNav";

const CHAIN = "solana:mainnet" as const;
const connectors = toSolanaWalletConnectors({ shouldAutoConnect: true });

export default function PrivyBridge({ appId, clientId }: { appId: string; clientId?: string | null }) {
  return (
    <PrivyProvider
      appId={appId}
      {...(clientId ? { clientId } : {})}
      config={{
        loginMethods: [...LOGIN_METHODS],
        appearance: {
          theme: "dark",
          accentColor: "#8b6cff",
          logo: "/brand/logo-dark.png",
          landingHeader: `Sign in to ${BRAND_NAME}`,
          loginMessage: HEADLINE,
          walletChainType: "solana-only",
          walletList: ["phantom", "solflare", "backpack", "detected_solana_wallets"],
          showWalletLoginFirst: false,
        },
        embeddedWallets: {
          solana: { createOnLogin: "users-without-wallets" },
          ethereum: { createOnLogin: "off" },
          showWalletUIs: true,
        },
        externalWallets: { solana: { connectors } },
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

function Bridge() {
  const { ready, authenticated, user, login, logout, linkWallet } = usePrivy();
  const { ready: walletsReady, wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  const { signAndSendTransaction } = useSignAndSendTransaction();
  const { exportWallet } = useExportWallet();
  const { createWallet } = useCreateWallet();
  const { active } = useAuth();

  const embedded = useMemo(() => embeddedAddresses(user), [user]);
  const list: AuthWallet[] = useMemo(
    () =>
      wallets.map((w) => {
        const isEmbedded = embedded.has(w.address) || w.standardWallet.name === "Privy";
        return { address: w.address, name: isEmbedded ? "Brace wallet" : w.standardWallet.name, icon: w.standardWallet.icon, kind: isEmbedded ? "embedded" : "linked" };
      }),
    [wallets, embedded],
  );

  // Session and wallets → the store.
  useEffect(() => {
    if (!ready) return;
    const signedIn = authenticated && Boolean(user);
    const pick = signedIn ? preferredWallet(list) : null;
    publishAuth({
      phase: ready && (!signedIn || walletsReady) ? "ready" : "loading",
      authenticated: signedIn,
      user: signedIn ? userOf(user) : null,
      wallets: signedIn ? list : [],
      active: signedIn ? (active && list.some((w) => w.address === active) ? active : pick) : null,
      error: null,
    });
  }, [ready, authenticated, user, list, walletsReady, active]);

  // The active wallet signs: attach it to the wallet store and save it as the book.
  const lastBook = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    const w = authenticated ? wallets.find((x) => x.address === active) : undefined;
    const meta = list.find((x) => x.address === w?.address);
    if (w && meta) {
      attachExternalWallet({
        name: meta.kind === "embedded" ? "Brace wallet (Privy)" : `${meta.name} (via Privy)`,
        icon: meta.icon,
        address: w.address,
        signTransaction: async (tx) => (await signTransaction({ transaction: tx, wallet: w, chain: CHAIN })).signedTransaction,
        signAndSendTransaction: async (tx) => (await signAndSendTransaction({ transaction: tx, wallet: w, chain: CHAIN })).signature,
        disconnect: () => logout(),
      });
      if (lastBook.current !== w.address) {
        lastBook.current = w.address;
        if (rememberBook(w.address)) window.dispatchEvent(new Event("brace:refresh"));
      }
    } else if (!authenticated) {
      attachExternalWallet(null);
      if (lastBook.current) {
        lastBook.current = null;
        forgetBook();
        window.dispatchEvent(new Event("brace:refresh"));
      }
    }
  }, [ready, authenticated, wallets, list, active, signTransaction, signAndSendTransaction, logout]);

  // Actions, once the SDK is ready.
  useEffect(() => {
    if (!ready) return;
    registerAuthActions({
      login: () => login(),
      logout: async () => {
        await logout();
        attachExternalWallet(null);
      },
      exportWallet: (address) => exportWallet({ address }),
      linkWallet: () => linkWallet({ walletChainType: "solana-only" }),
      createWallet: async () => {
        await createWallet();
      },
      fund: async () => undefined,
    });
    return () => registerAuthActions(null);
  }, [ready, login, logout, linkWallet, exportWallet, createWallet]);

  return null;
}
