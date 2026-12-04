import { cachedCalendar } from "@/lib/calendar/cached";
import { getMarkets, getMarketStats } from "@/lib/phoenix";
import { cacheHeaders, json } from "../_lib/http";
import { eventHref } from "../../../_lib/links";

/**
 * GET /api/v1/search
 * The search palette's index: every Phoenix market (symbol, name, class,
 * mark, 24h change) and every calendar row of the next 60 days. Built from
 * two cached reads; ~12 KB gzipped. The palette fetches it once, on first open.
 */
export async function GET() {
  const now = Date.now();
  // Prices are a nicety in search: never wait more than 2.5 s for them.
  const [markets, stats, rows] = await Promise.all([
    getMarkets().catch(() => null),
    Promise.race([getMarketStats(), new Promise<null>((r) => setTimeout(() => r(null), 2500))]),
    cachedCalendar({ from: now - 86_400_000, to: now + 60 * 86_400_000 }).catch(() => []),
  ]);
  const m = markets
    ? [...markets.values()].map((x) => {
        const st = stats?.get(x.symbol);
        return { s: x.symbol, n: x.name, c: x.assetClass, p: st?.markPrice ?? null, ch: st?.change24h ?? null, oi: Math.round(st?.openInterestUsd ?? 0) };
      })
    : [];
  m.sort((a, b) => b.oi - a.oi);
  const e = rows.map((r) => ({ id: r.id, h: eventHref(r), t: r.title, at: r.at, cat: r.category, imp: r.impact }));
  return json({ markets: m, events: e }, { headers: cacheHeaders(60, 300) });
}
