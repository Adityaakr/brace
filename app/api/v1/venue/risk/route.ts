import { instrument } from "@/lib/stats/counters";
import { after } from "next/server";
import { getMarketStats } from "@/lib/phoenix/stats";
import { getVenueRisk, refreshVenueRisk, VENUE_FRESH_MS } from "@/lib/phoenix/venue";
import { cacheHeaders, error, json, preflight } from "../../_lib/http";

/** The refresh scan runs after the response and reads ~170 wallets (~2 min). */
export const maxDuration = 300;

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * GET /api/v1/venue/risk
 * Venue-wide event risk on Phoenix: every active trader's positions quoted
 * through each near-term release. Per event: OI, OI and positions above the
 * at-risk threshold (25% liq odds, `AT_RISK`), expected liquidated notional, odds bands,
 * per-symbol risk and the riskiest positions (wallets shortened).
 * Served from the last scan; a scan older than 15 minutes is refreshed in the
 * background after this response.
 */
async function handleGET() {
  let read;
  try {
    read = await getVenueRisk();
  } catch {
    return error(503, "storage", "Venue risk storage is not configured on this deployment.");
  }
  if (read.refreshDue) {
    after(async () => {
      try {
        await refreshVenueRisk();
      } catch (err) {
        console.error("venue risk refresh failed", err);
      }
    });
  }
  if (!read.risk) {
    return json(
      { status: "warming", message: "The first venue scan is running; retry in about two minutes.", refreshing: read.refreshDue },
      { status: 202, headers: { "cache-control": "no-store", "retry-after": "120" } },
    );
  }
  const r = read.risk;
  // Phoenix's own OI (one side, at mark), to show how much the trader scan covers:
  // spline/LP inventory is not in the trader index, so trader positions sum to less.
  const stats = await getMarketStats();
  const venueOiUsd = stats ? Math.round([...stats.values()].reduce((s, m) => s + m.openInterestUsd, 0)) : null;
  return json(
    {
      status: "ok",
      scannedAt: iso(r.scannedAt),
      ageSeconds: Math.round((read.ageMs ?? 0) / 1000),
      stale: (read.ageMs ?? 0) > VENUE_FRESH_MS,
      refreshing: read.refreshDue,
      coverage: { ...r.coverage, venueOiUsd, note: "Positions of every trader in Phoenix's Global Trader Index. Venue OI (one side) also includes liquidity-provider inventory, which is not scanned." },
      events: r.events.map((e) => ({ ...e, event: { ...e.event, releaseAt: iso(e.event.releaseAt) } })),
      perf: r.perf,
    },
    { headers: cacheHeaders(60, 600) },
  );
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/venue/risk", handleGET);
