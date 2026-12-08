/**
 * Privy configuration. The app id is public (it ships to the browser); the
 * app secret is never needed by Brace: sign-in, wallet creation and signing
 * all happen in the browser, and Brace's server only ever sees a public
 * wallet address. See README "Sign-in (Privy)".
 */
export function privyAppId(): string | null {
  const id = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim();
  return id ? id : null;
}

/** Optional Privy client id (per-environment app client); null uses the app's default client. */
export function privyClientId(): string | null {
  const id = process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID?.trim();
  return id ? id : null;
}

/**
 * Sign-in methods Privy handles. Email only: the Brace Markets Privy app has
 * email enabled and Google, X and Solana wallet sign-in off, so Phantom,
 * Solflare and other wallets connect directly through Wallet Standard
 * (lib/wallet/store.ts) instead of through Privy.
 */
export const LOGIN_METHODS = ["email"] as const;
