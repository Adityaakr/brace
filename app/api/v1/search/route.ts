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
  // Prices and events must not hold markets hostage on a cold start: wait at most
  // 2.5 s for prices and 4 s for the calendar, and cache a partial answer briefly.
  const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
  const [markets, stats, cal] = await Promise.all([
    getMarkets().catch(() => null),
    within(getMarketStats(), 2500),
    within(cachedCalendar({ from: now - 86_400_000, to: now + 60 * 86_400_000 }).catch(() => []), 4000),
  ]);
  const rows = cal ?? [];
  const m = markets
    ? [...markets.values()].map((x) => {
        const st = stats?.get(x.symbol);
        return { s: x.symbol, n: x.name, c: x.assetClass, p: st?.markPrice ?? null, ch: st?.change24h ?? null, oi: Math.round(st?.openInterestUsd ?? 0) };
      })
    : [];
  m.sort((a, b) => b.oi - a.oi);
  const e = rows.map((r) => ({ id: r.id, h: eventHref(r), t: r.title, at: r.at, cat: r.category, imp: r.impact }));
  const partial = !stats || !cal;
  return json({ markets: m, events: e }, { headers: partial ? cacheHeaders(5, 30) : cacheHeaders(60, 300) });
}
