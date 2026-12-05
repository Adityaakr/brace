/**
 * Which World market covers which Brace event, and which hourly Up/Down
 * series covers which perp. Pure and client-safe.
 *
 *   fed-2026-12-09  →  WXFEDTARGET-26DEC  ("FOMC December 9, 2026", checked on world.xyz Dec 5)
 *
 * Later Fed meetings follow World's ticker pattern WXFEDTARGET-{YY}{MON}.
 * World lists no monthly CPI, jobs or PPI market, so those releases have no
 * World hedge; their crowd odds stay on Kalshi and Polymarket, read only.
 */
export interface WorldEventLink {
  ticker: string;
  /** World's bracket names we expect, for the deep link when quotes are unavailable. */
  hawkish: string;
  dovish: string;
}

/** Explicit map, verified against world.xyz. Wins over the derived pattern. */
export const WORLD_EVENTS: Record<string, WorldEventLink> = {
  "fed-2026-12-09": { ticker: "WXFEDTARGET-26DEC", hawkish: "50+ bps increase", dovish: "No change" },
};

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** The World event for a Brace event id, or null when World lists none. */
export function worldEventFor(eventId: string): WorldEventLink | null {
  const known = WORLD_EVENTS[eventId];
  if (known) return known;
  const m = /^fed-(\d{4})-(\d{2})-(\d{2})$/.exec(eventId);
  if (!m) return null;
  const yy = m[1].slice(2);
  const mon = MON[Number(m[2]) - 1];
  return mon ? { ticker: `WXFEDTARGET-${yy}${mon}`, hawkish: "the most hawkish bracket", dovish: "No change" } : null;
}

/** Perps World runs hourly Up/Down rounds for (series WX{ASSET}60M). */
export const UPDOWN_ASSETS = ["SOL", "BTC", "ETH", "XRP", "HYPE"] as const;

/** "SOL-PERP" / "SOL" → "SOL"; null when World has no rounds for it. */
export function updownAsset(symbol: string): (typeof UPDOWN_ASSETS)[number] | null {
  const a = symbol.toUpperCase().replace(/[-_/]?(PERP|USD|USDC)$/, "");
  return (UPDOWN_ASSETS as readonly string[]).includes(a) ? (a as (typeof UPDOWN_ASSETS)[number]) : null;
}

export const updownSeries = (asset: string) => `WX${asset.toUpperCase()}60M`;

/** World's crypto page, where the hourly rounds are listed. */
export const WORLD_CRYPTO_URL = "https://world.xyz/markets/crypto";

/**
 * The hourly round to buy for a release: the one open at the release whose
 * close leaves the most of the reaction inside it. A round that closes at the
 * release minute holds none of it and is skipped.
 */
export function pickRound<T extends { openTime: number; closeTime: number; status: string }>(rounds: T[], releaseAt: number): T | null {
  const open = rounds.filter((r) => (r.status === "active" || r.status === "") && r.openTime <= releaseAt && r.closeTime > releaseAt + 5 * 60_000);
  return open.sort((a, b) => b.closeTime - releaseAt - (a.closeTime - releaseAt))[0] ?? null;
}
