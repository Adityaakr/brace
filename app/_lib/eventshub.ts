/**
 * The Events hub: every calendar row from yesterday to 60 days out, with
 * what each does to Phoenix. Cost is bounded by distance: rows in the next
 * two weeks get the crowd's headline, the market they shake most and its
 * 20x liq odds, and the signed-in trader's worst odds through them; rows
 * further out get the typical move only (no engine calls).
 */
import { classifySymbol } from "@/config/models";
import { rowMoves, type CalendarCategory, type CalendarRow } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import { computeLiqOdds } from "@/lib/odds";
import { getAccount, getMarkets, type MarketInfo } from "@/lib/phoenix";
import { getMarketsView, type MarketRow } from "./catalog";
import { crowdFor } from "./crowd";
import { defForRow, movedMarkets, oddsAt, riskThrough, typicalMove } from "./eventrisk";

const DAY = 86_400_000;
const NEAR = 14 * DAY;

export const HUB_FILTERS = [
  { k: "all", label: "All", cats: null },
  { k: "macro", label: "Macro", cats: ["inflation", "jobs-growth", "supply"] },
  { k: "rates", label: "Rates", cats: ["rates"] },
  { k: "earnings", label: "Earnings", cats: ["earnings"] },
  { k: "crypto", label: "Crypto", cats: ["crypto"] },
  { k: "commodities", label: "Commodities", cats: ["commodities"] },
  { k: "politics", label: "Politics", cats: ["politics"] },
  { k: "sports", label: "Sports", cats: ["sports"] },
  { k: "hours", label: "Market hours", cats: ["hours"] },
] as const satisfies readonly { k: string; label: string; cats: readonly CalendarCategory[] | null }[];
export type HubFilter = (typeof HUB_FILTERS)[number]["k"];

export interface HubRow {
  row: CalendarRow;
  /** The market it shakes most (open interest × typical move), with that move. */
  lead: { symbol: string; move: number; odds20: number | null } | null;
  marketsMoved: number;
  crowd: { headline: string; source: string } | null;
  /** The signed-in trader's worst liq odds through it, and how many positions it touches. */
  mine: { odds: number; positions: number } | null;
}

export interface Hub {
  rows: HubRow[];
  counts: Record<HubFilter, number>;
  /** High-impact rows in the next 7 days. */
  highThisWeek: number;
  /** Rows in the next 14 days that move the trader's book. */
  touchingBook: number;
}

export function filterOf(k: string | undefined): HubFilter {
  return HUB_FILTERS.some((f) => f.k === k) ? (k as HubFilter) : "all";
}

export async function getHub(now: number, book: string | null): Promise<Hub> {
  const [rows, view, info, account] = await Promise.all([
    cachedCalendar({ from: now - DAY, to: now + 60 * DAY }).catch(() => [] as CalendarRow[]),
    getMarketsView(now).catch(() => null),
    getMarkets().catch(() => new Map<string, MarketInfo>()),
    book ? getAccount(book).catch(() => null) : Promise.resolve(null),
  ]);
  const markets: MarketRow[] = view?.rows ?? [];
  const near = (r: CalendarRow) => r.at - now < NEAR;

  // One crowd read per catalog key, near rows only (each is cached a minute across visitors).
  const keys = [...new Set(rows.filter((r) => near(r) && r.crowdKey).map((r) => r.crowdKey!))];
  const crowds = new Map(await Promise.all(keys.map(async (k) => [k, await crowdFor(k)] as const)));

  const out: HubRow[] = rows.map((row) => {
    const moved = movedMarkets(row, markets);
    let lead: HubRow["lead"] = null;
    let best = 0;
    for (const m of moved) {
      const move = typicalMove(row, m.symbol, m.assetClass);
      const w = (m.oiUsd + 1) * move;
      if (move > 0 && w > best) {
        best = w;
        lead = { symbol: m.symbol, move, odds20: null };
      }
    }
    if (lead && near(row)) {
      const m = moved.find((x) => x.symbol === lead!.symbol)!;
      const mi = info.get(m.symbol);
      if (mi) {
        const o = oddsAt(riskThrough(row, mi), Math.min(20, m.maxLeverage));
        lead.odds20 = Math.max(o.long, o.short);
      }
    }
    const c = row.crowdKey ? crowds.get(row.crowdKey) : null;
    let mine: HubRow["mine"] = null;
    if (account && near(row) && row.at > now - 3600_000) {
      const hit = account.positions.filter((p) => rowMoves(row, p.symbol));
      if (hit.length) {
        const def = defForRow(row);
        const worst = Math.max(...hit.map((p) => computeLiqOdds(p, def, { assetClass: classifySymbol(p.symbol) }).withEvent));
        mine = { odds: worst, positions: hit.length };
      }
    }
    return { row, lead, marketsMoved: moved.length, crowd: c ? { headline: c.headline, source: c.source } : null, mine };
  });

  const counts = Object.fromEntries(HUB_FILTERS.map((f) => [f.k, f.cats ? rows.filter((r) => (f.cats as readonly string[]).includes(r.category)).length : rows.length])) as Record<HubFilter, number>;
  return {
    rows: out,
    counts,
    highThisWeek: rows.filter((r) => r.impact === "high" && r.at > now && r.at - now < 7 * DAY).length,
    touchingBook: out.filter((r) => r.mine).length,
  };
}
