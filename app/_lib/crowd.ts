/**
 * Crowd odds for the UI: one calendar row's prediction market, and the
 * price history behind its chart. Both are `use cache` so a busy home page
 * costs each source about one read per minute, shared by every visitor.
 * Kalshi is never read unless KALSHI_PUBLIC_DISPLAY is on (lib/crowd enforces it).
 */
import { cacheLife, cacheTag } from "next/cache";
import { crowd, type CrowdMarket } from "@/lib/crowd";
import { toLadder, type Ladder } from "@/lib/crowd/implied";
import { PolymarketSource, type PricePoint } from "@/lib/crowd/polymarket";

/** Assets with crowd touch ladders (Polymarket weekly and monthly, Hyperliquid's BTC). */
export const LADDER_ASSETS = new Set(["SOL", "BTC", "ETH"]);

/**
 * The crowd's "touches $K by date" ladders on an asset, reduced to what the
 * liq-odds fit needs (a few hundred bytes each), soonest expiry first. [] for
 * assets nobody lists, or when every source fails.
 */
export async function crowdLadders(asset: string): Promise<Ladder[]> {
  "use cache: remote";
  cacheLife({ stale: 30, revalidate: 60, expire: 900 });
  cacheTag("crowd", `crowd:ladders:${asset}`);
  if (!LADDER_ASSETS.has(asset.toUpperCase())) return [];
  try {
    const ms = await crowd().touchLadders(asset);
    return ms.map(toLadder).filter((l): l is Ladder => l !== null);
  } catch {
    return [];
  }
}

/** The crowd's market for a catalog key ("fed", "cpi", "payrolls"), best source first; null when none answers. */
export async function crowdFor(key: string): Promise<CrowdMarket | null> {
  "use cache: remote";
  cacheLife({ stale: 30, revalidate: 60, expire: 900 });
  cacheTag("crowd", `crowd:key:${key}`);
  try {
    const [m] = await crowd().forKey(key);
    return m ?? null;
  } catch {
    return null;
  }
}

let pm: PolymarketSource | null = null;

/** One outcome token's price history (hourly over a week), oldest first; [] when Polymarket does not answer. */
export async function crowdHistory(tokenId: string): Promise<PricePoint[]> {
  "use cache: remote";
  cacheLife({ stale: 120, revalidate: 300, expire: 3600 });
  cacheTag("crowd", "crowd:history");
  pm ??= new PolymarketSource();
  try {
    const pts = await pm.history(tokenId, "1w", 120);
    // Keep the chart light: at most 120 points.
    const step = Math.max(1, Math.ceil(pts.length / 120));
    return pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  } catch {
    return [];
  }
}

export interface CrowdSeries {
  label: string;
  prob: number;
  points: PricePoint[];
}

/**
 * The top outcomes of a crowd market with their history, for the odds chart.
 * Polymarket's CLOB publishes history, and Jupiter re-serves those same books
 * (same token ids), so both chart; other sources render the bars alone.
 */
export async function crowdSeries(m: CrowdMarket, top = 3): Promise<CrowdSeries[]> {
  const outs = [...m.outcomes].filter((o) => !o.settled).sort((a, b) => b.prob - a.prob).slice(0, top);
  if (m.source !== "polymarket" && m.source !== "jupiter") return outs.map((o) => ({ label: o.label, prob: o.prob, points: [] }));
  const hist = await Promise.all(outs.map((o) => (o.ref ? crowdHistory(o.ref) : Promise.resolve([]))));
  return outs.map((o, i) => ({ label: o.label, prob: o.prob, points: hist[i]! }));
}
