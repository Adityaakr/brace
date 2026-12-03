/**
 * Mobile wallet entry points. A phone browser has no extension wallets, so
 * the way in is to reopen the current page inside the wallet's own browser,
 * where Wallet Standard discovery then finds it. Pure helpers, no DOM.
 */

export interface MobileWallet {
  id: "phantom" | "solflare" | "backpack";
  name: string;
  /** Universal link that opens `url` in the wallet's in-app browser. */
  browse(url: string, ref: string): string;
  install: string;
}

export const MOBILE_WALLETS: MobileWallet[] = [
  {
    id: "phantom",
    name: "Phantom",
    browse: (url, ref) => `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}`,
    install: "https://phantom.com/download",
  },
  {
    id: "solflare",
    name: "Solflare",
    browse: (url, ref) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}`,
    install: "https://solflare.com/download",
  },
  {
    id: "backpack",
    name: "Backpack",
    browse: (url, ref) => `https://backpack.app/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}`,
    install: "https://backpack.app/download",
  },
];

/** Phones and tablets, where extension wallets do not exist. */
export function isMobileUA(ua: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle|BlackBerry|Opera Mini|IEMobile/i.test(ua);
}

export function isAndroidUA(ua: string): boolean {
  return /Android/i.test(ua);
}

/** Inside a wallet's in-app browser the provider is injected; no deep link needed. */
export function inWalletBrowser(ua: string): boolean {
  return /Phantom|Solflare|Backpack/i.test(ua);
}
