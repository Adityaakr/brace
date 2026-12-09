import { instrument } from "@/lib/stats/counters";
import { calendarEvents, phase, upcomingEvents } from "@/lib/events";
import { getMarkets } from "@/lib/phoenix/markets";
import type { EventKind } from "@/lib/types";
import { cacheHeaders, error, json, preflight } from "../_lib/http";
import { wireEvent } from "../_lib/quote";

const KINDS: EventKind[] = ["jobs", "cpi", "fomc", "fomc-presser", "pce", "gdp", "earnings", "other"];
const EARNINGS_DEFAULT_DAYS = 14;

function time(v: string | null): number | undefined | null {
  if (v === null) return undefined;
  const t = /^\d+$/.test(v) ? Number(v) : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * GET /api/v1/events
 *   (default)          upcoming releases: macro slate + earnings in the next 14 days
 *   ?all=1             the full calendar: 2026 history, scheduled macro releases
 *                      (Fed into 2028) and every earnings date Phoenix lists
 *   ?from=&to=         ISO date/time or epoch ms, inclusive
 *   ?kind=cpi,jobs     filter by kind
 * Each event carries `phase`: upcoming | live | done.
 */
async function handleGET(request: Request) {
  const q = new URL(request.url).searchParams;
  const now = Date.now();
  const all = q.get("all") === "1";
  const from = time(q.get("from"));
  const to = time(q.get("to"));
  if (from === null || to === null) return error(400, "invalid_time", "from/to must be ISO dates or epoch ms.");
  const kinds = q.get("kind")?.split(",").filter(Boolean) as EventKind[] | undefined;
  if (kinds?.some((k) => !KINDS.includes(k))) return error(400, "invalid_kind", `kind must be one of ${KINDS.join(", ")}.`);

  const markets = await getMarkets();
  const ranged = all || from !== undefined || to !== undefined;
  const events = ranged
    ? calendarEvents({ from, to, kinds, markets: markets.values() })
    : upcomingEvents(
        calendarEvents({ from: now - 3 * 3600_000, kinds, markets: markets.values() }).filter(
          (e) => e.kind !== "earnings" || e.releaseAt <= now + EARNINGS_DEFAULT_DAYS * 86_400_000,
        ),
        now,
      );
  return json(
    { asOf: new Date(now).toISOString(), count: events.length, events: events.map((e) => ({ ...wireEvent(e), phase: phase(e, now) })) },
    { headers: cacheHeaders(60, 600) },
  );
}

export function OPTIONS() {
  return preflight();
}

export const GET = instrument("v1/events", handleGET);
