/**
 * World (world.xyz) configuration, read on the server only.
 *
 *   WORLD_API_KEY      the key World issues; every World host requires it
 *                      (each answers 403 without one). Never sent to the browser.
 *   WORLD_API_URL      Metadata API, default https://api.world.xyz
 *   WORLD_QUOTE_URL    Order (quote) API, default https://quote-api.world.xyz
 *   WORLD_LANDER_URL   Lander (transaction submission), default https://lander.world.xyz
 *   WORLD_FEE_ACCOUNT  optional CASH token account for Brace's platform fee
 *   WORLD_FEE_SCALE    optional platform fee scale (0–999, 3 implied decimals; default 10 = 0.010)
 *   BRACE_WORLD=0      switch World off even with a key
 *
 * World's own web app talks to `*.workers.dev` proxies. Those are World's
 * private plumbing, not a third-party API, so any URL pointing there is
 * refused here rather than silently used.
 */

export const WORLD_DEFAULTS = {
  apiUrl: "https://api.world.xyz",
  quoteUrl: "https://quote-api.world.xyz",
  landerUrl: "https://lander.world.xyz",
} as const;

/** World's settlement token (6 decimals). */
export const CASH_MINT = "CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH";
/** What Phoenix traders hold: hedges are paid in USDC, routed USDC → CASH → outcome by World. */
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const TOKEN_DECIMALS = 1_000_000;

export interface WorldConfig {
  /** True when a key is set and World is not switched off. */
  configured: boolean;
  apiKey: string | null;
  apiUrl: string;
  quoteUrl: string;
  landerUrl: string;
  feeAccount: string | null;
  feeScale: number;
  /** Why World is off, in words a trader can read. Null when configured. */
  reason: string | null;
}

function cleanUrl(v: string | undefined, fallback: string): string {
  const raw = v?.trim() || fallback;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`World URL is not valid: ${raw}`);
  }
  // Plain http only for a local mock World (scripts/world-mock.ts), never in production.
  const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1") && process.env.VERCEL_ENV !== "production";
  if (u.protocol !== "https:" && !local) throw new Error(`World URL must be https: ${raw}`);
  if (/(^|\.)workers\.dev$/i.test(u.hostname)) {
    throw new Error("World's workers.dev proxies are World's private web-app plumbing; use the documented hosts.");
  }
  return raw.replace(/\/+$/, "");
}

export function worldConfig(env: Record<string, string | undefined> = process.env): WorldConfig {
  const apiKey = env.WORLD_API_KEY?.trim() || null;
  const off = env.BRACE_WORLD === "0";
  const scale = Number(env.WORLD_FEE_SCALE ?? 10);
  return {
    configured: !!apiKey && !off,
    apiKey: off ? null : apiKey,
    apiUrl: cleanUrl(env.WORLD_API_URL, WORLD_DEFAULTS.apiUrl),
    quoteUrl: cleanUrl(env.WORLD_QUOTE_URL, WORLD_DEFAULTS.quoteUrl),
    landerUrl: cleanUrl(env.WORLD_LANDER_URL, WORLD_DEFAULTS.landerUrl),
    feeAccount: env.WORLD_FEE_ACCOUNT?.trim() || null,
    feeScale: Number.isInteger(scale) && scale >= 0 && scale <= 999 ? scale : 10,
    reason: off ? "World is switched off on this deployment." : apiKey ? null : "World quotes are off on this deployment: no World API key is set.",
  };
}

/** World's public pages, for deep links and "source" marks. */
export const worldEventUrl = (ticker: string) => `https://world.xyz/event/${encodeURIComponent(ticker)}`;
export const worldMarketUrl = (ticker: string) => `https://world.xyz/market/${encodeURIComponent(ticker)}`;
