import { instrument } from "@/lib/stats/counters";
import { cachedCalendar } from "@/lib/calendar/cached";
import { getMarkets, getMarketStats } from "@/lib/phoenix";
import { world } from "@/lib/world/client";
import { worldEventFor } from "@/lib/world/events";
import { ROUND_ASSETS } from "@/lib/world/updown";
import { cacheHeaders, json } from "../_lib/http";
import { eventHref } from "../../../_lib/links";

/** One World market in the index: an Up/Down series or a macro event World lists. */
interface WorldHit {
  /** Stable id: the series ("WXSOL") or the event ticker. */
  id: string;
  kind: "updown" | "event";
  /** Display title ("SOL Up or Down", "Fed decision, Dec 9"). */
  t: string;
  /** Brace page that trades it. */
  h: string;
  /** Asset for an Up/Down series, else null. */
  a: string | null;
  /** Leading odds: the 1-hour round's Up, or the event's most likely bracket; null when World did not answer in time. */
  o: { label: string; p: number } | null;
  /** Close time of the round the odds belong to, or the event's strike time, epoch ms. */
  at: number | null;
}

const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/**
 * World's markets Brace trades: the Up/Down series per asset and the Fed
 * decisions in the calendar. Empty when World is not configured on this
 * deployment (no key), so the palette never lists a dead venue. Odds are
 * attached when World answers within the budget; otherwise the market is
 * listed without them.
 */
async function worldIndex(now: number, cal: { id: string; eventId?: string; at: number; title: string }[]): Promise<WorldHit[]> {
  const w = world();
  if (!w.configured) return [];
  const boards = await Promise.all(ROUND_ASSETS.map((a) => within(w.rounds(a, now).catch(() => null), 2000)));
  const out: WorldHit[] = ROUND_ASSETS.map((a, i) => {
    const hour = boards[i]?.rounds.find((r) => r.windowMin === 60) ?? boards[i]?.rounds.at(-1) ?? null;
    return {
      id: `WX${a}`,
      kind: "updown",
      t: `${a} Up or Down`,
      h: `/trade/${a}#world-rounds-${a}`,
      a,
      o: hour?.up == null ? null : { label: `Up · ${hour.windowMin === 60 ? "1h" : `${hour.windowMin}m`}`, p: hour.up },
      at: hour?.closeTime ?? null,
    };
  });
  const seen = new Set<string>();
  const macro = cal
    .filter((r) => r.at > now)
    .map((r) => ({ r, link: worldEventFor(r.eventId ?? r.id) }))
    .filter((x): x is { r: typeof x.r; link: NonNullable<typeof x.link> } => !!x.link && !seen.has(x.link.ticker) && !!seen.add(x.link.ticker))
    .slice(0, 2);
  const events = await Promise.all(macro.map(({ link }) => within(w.event(link.ticker).catch(() => null), 2000)));
  macro.forEach(({ r, link }, i) => {
    const top = events[i]?.markets.filter((m) => m.prob != null).sort((a, b) => b.prob! - a.prob!)[0];
    out.push({ id: link.ticker, kind: "event", t: r.title, h: `${eventHref(r)}#world`, a: null, o: top ? { label: top.label, p: top.prob! } : null, at: r.at });
  });
  return out;
}

/**
 * GET /api/v1/search
 * The search palette's index: every Phoenix market (symbol, name, class,
 * mark, 24h change, logo, colour), every calendar row of the next 60 days,
 * and the World markets Brace trades (Up/Down series and macro events, with
 * their leading odds when World answers). Built from cached reads; the
 * palette fetches it once, on first open.
 */
async function handleGET() {
  const now = Date.now();
  // Prices, events and World must not hold markets hostage on a cold start: wait at most
  // 2.5 s for prices, 4 s for the calendar and 2 s per World read, and cache a partial answer briefly.
  const [markets, stats, cal] = await Promise.all([
    getMarkets().catch(() => null),
    within(getMarketStats(), 2500),
    within(cachedCalendar({ from: now - 86_400_000, to: now + 60 * 86_400_000 }).catch(() => []), 4000),
  ]);
  const rows = cal ?? [];
  const wd = await worldIndex(now, rows).catch(() => []);
  const m = markets
    ? [...markets.values()].map((x) => {
        const st = stats?.get(x.symbol);
        return {
          s: x.symbol,
          n: x.name,
          c: x.assetClass,
          p: st?.markPrice ?? null,
          ch: st?.change24h ?? null,
          oi: Math.round(st?.openInterestUsd ?? 0),
          ...(x.logoUri ? { l: x.logoUri } : {}),
          ...(x.displayColor ? { k: x.displayColor } : {}),
        };
      })
    : [];
  m.sort((a, b) => b.oi - a.oi);
  const e = rows.map((r) => ({ id: r.id, h: eventHref(r), t: r.title, at: r.at, cat: r.category, imp: r.impact }));
  // World odds move by the second: a full answer is cached 20 s; a cold one (no prices or no calendar yet) 5 s.
  const partial = !stats || !cal;
  return json({ asOf: now, markets: m, events: e, world: wd }, { headers: partial ? cacheHeaders(5, 30) : cacheHeaders(wd.length ? 20 : 60, 300) });
}

export const GET = instrument("v1/search", handleGET);
