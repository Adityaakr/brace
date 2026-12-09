import { instrument } from "@/lib/stats/counters";
import { CATEGORY_ORDER, categoryCounts, liveCalendar, type CalendarCategory, type CalendarRow, type Impact } from "@/lib/calendar";
import { cacheHeaders, clientKey, error, json, preflight, rateLimiter } from "../_lib/http";

const limit = rateLimiter(120, 60_000);
const IMPACTS: Impact[] = ["low", "medium", "high"];
const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString());

function time(v: string | null): number | undefined | null {
  if (v === null) return undefined;
  const t = /^\d+$/.test(v) ? Number(v) : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

const wire = (r: CalendarRow) => ({ ...r, at: iso(r.at), ...(r.endAt ? { endAt: iso(r.endAt) } : {}) });

/**
 * GET /api/v1/calendar
 *   (default)                 one week back to 90 days ahead
 *   ?from=&to=                ISO date/time or epoch ms, inclusive
 *   ?category=rates,earnings  rates | inflation | jobs-growth | supply | earnings |
 *                             crypto | hours | commodities | politics | sports
 *   ?symbol=GBPUSD,SOL        only rows that move these Phoenix markets
 *   ?impact=medium            minimum impact: low | medium | high
 * Rows carry category, impact, the markets they move, a source link, how the
 * date was verified, this week's consensus/prior where known, and `crowdKey`
 * (GET /api/v1/crowd?key=…) / `eventId` (/e/{id}) links.
 */
async function handleGET(request: Request) {
  if (!limit(clientKey(request.headers))) return error(429, "rate_limited", "Too many requests; retry in a minute.", { "retry-after": "60" });
  const q = new URL(request.url).searchParams;
  const from = time(q.get("from"));
  const to = time(q.get("to"));
  if (from === null || to === null) return error(400, "invalid_time", "from/to must be ISO dates or epoch ms.");
  if (from !== undefined && to !== undefined && to - from > 400 * 86_400_000) return error(400, "range_too_long", "Ask for at most 400 days at a time.");
  const categories = q.get("category")?.split(",").filter(Boolean) as CalendarCategory[] | undefined;
  if (categories?.some((c) => !CATEGORY_ORDER.includes(c))) return error(400, "invalid_category", `category must be one of ${CATEGORY_ORDER.join(", ")}.`);
  const minImpact = (q.get("impact") ?? undefined) as Impact | undefined;
  if (minImpact && !IMPACTS.includes(minImpact)) return error(400, "invalid_impact", "impact must be low, medium or high.");
  const symbols = q.get("symbol")?.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);

  const now = Date.now();
  const rows = await liveCalendar({ from, to, categories, minImpact, symbols, now });
  return json(
    { asOf: new Date(now).toISOString(), count: rows.length, categories: categoryCounts(rows), rows: rows.map(wire) },
    { headers: cacheHeaders(300, 3600) },
  );
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/calendar", handleGET);
