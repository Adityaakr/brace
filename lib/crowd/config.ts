/**
 * Which crowd-odds sources Brace may show, from env. One switch per concern:
 *
 *   KALSHI_PUBLIC_DISPLAY=0   hide Kalshi prices on every public page and API
 *                             (default on). Kalshi's Data Terms forbid public
 *                             display without written consent; this is the
 *                             single switch for that decision.
 *   CROWD_SOURCES             display priority, comma separated
 *                             (default "jupiter,polymarket,hyperliquid,kalshi").
 *                             A source left out is never called.
 *   CROWD_TTL_SECONDS         server cache freshness for crowd reads (default 60).
 */
import type { CrowdSource } from "./types";

export type Env = Record<string, string | undefined>;

const ALL: CrowdSource[] = ["polymarket", "hyperliquid", "kalshi", "jupiter"];
const DEFAULT_ORDER: CrowdSource[] = ["jupiter", "polymarket", "hyperliquid", "kalshi"];

const off = (v: string | undefined) => v !== undefined && /^(0|false|no|off)$/i.test(v.trim());

/** True unless KALSHI_PUBLIC_DISPLAY is set to 0/false/no/off. */
export function kalshiPublicDisplay(env: Env = process.env): boolean {
  return !off(env.KALSHI_PUBLIC_DISPLAY);
}

/** Enabled sources in display priority. Kalshi drops out when public display is off. */
export function crowdSources(env: Env = process.env): CrowdSource[] {
  const raw = env.CROWD_SOURCES?.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const order = raw?.length ? (raw.filter((s): s is CrowdSource => (ALL as string[]).includes(s))) : DEFAULT_ORDER;
  const uniq = [...new Set(order)];
  return kalshiPublicDisplay(env) ? uniq : uniq.filter((s) => s !== "kalshi");
}

/** Server cache freshness for crowd reads, ms (default 60 s, clamped to 5 s–10 min). */
export function crowdTtlMs(env: Env = process.env): number {
  const s = Number(env.CROWD_TTL_SECONDS);
  return Number.isFinite(s) && s > 0 ? Math.min(600, Math.max(5, s)) * 1000 : 60_000;
}
