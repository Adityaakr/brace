/**
 * The landing page's data. Everything is live: it reuses the home page's
 * joins (getHome: markets, calendar, crowd odds, all cached upstream) and
 * adds one thing the landing explains, a leverage ladder: for one real
 * market and its next release, the liquidation distance and the modeled
 * odds of touching it on a quiet day and through the release, at every
 * leverage from 2x to the market's max. Same engine as every other number
 * on Brace (lib/odds), computed once per market and release.
 */
import type { CalendarRow } from "@/lib/calendar";
import { getMarkets, type MarketInfo } from "@/lib/phoenix";
import { eventTouch, isolatedDistance, maintenanceRateFor, modelFor, quietTouch } from "@/lib/odds";
import { classifySymbol } from "@/config/models";
import { getHome, type HomeData } from "./home";
import { defForRow, movedMarkets } from "./eventrisk";

export interface LadderRung {
  leverage: number;
  /** Price move to liquidation for each side, as a fraction of the mark. */
  distance: { long: number; short: number };
  long: { quiet: number; event: number };
  short: { quiet: number; event: number };
}

export interface Ladder {
  symbol: string;
  name: string;
  logoUri?: string;
  mark: number | null;
  maxLeverage: number;
  event: { title: string; short: string; at: number; href: string };
  rungs: LadderRung[];
}

const LEVS = [2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100];

/** The ladder for one market through one release. Pure: exported for tests. */
export function ladderFor(m: MarketInfo, row: CalendarRow): LadderRung[] {
  const assetClass = m.assetClass ?? classifySymbol(m.symbol);
  const maxLev = m.tiers[0]?.maxLeverage ?? 20;
  const mRate = maintenanceRateFor(m, 0) || 0.5 / maxLev;
  const { model, window, annualVol } = modelFor({ symbol: m.symbol }, defForRow(row), { assetClass });
  const levs = [...new Set([...LEVS.filter((l) => l < maxLev), maxLev])];
  const side = (s: "long" | "short", d: number) => ({ quiet: quietTouch(d, s, annualVol, window.minutes), event: eventTouch(d, s, model, window) });
  return levs.map((leverage) => {
    const dl = isolatedDistance("long", 1 / leverage, mRate);
    const ds = isolatedDistance("short", 1 / leverage, mRate);
    return { leverage, distance: { long: dl, short: ds }, long: side("long", dl), short: side("short", ds) };
  });
}

/** The first rung at or above a leverage, else the market's highest. */
export function rungAt(l: Ladder, leverage: number): LadderRung {
  return l.rungs.find((r) => r.leverage >= leverage) ?? l.rungs.at(-1)!;
}

const memo = new Map<string, LadderRung[]>();

export interface LandingData {
  home: HomeData;
  ladder: Ladder | null;
}

/** Home data plus the ladder for the most-traded market the next high-impact release moves. */
export async function getLanding(now: number): Promise<LandingData> {
  const [home, markets] = await Promise.all([getHome(now), getMarkets().catch(() => null)]);
  let ladder: Ladder | null = null;
  const hero = home.heroes[0];
  if (hero && markets) {
    const pick = ["SOL", "BTC", "ETH"].map((s) => home.markets.find((r) => r.symbol === s)).find((r) => r && movedMarkets(hero.row, [r]).length) ?? movedMarkets(hero.row, home.markets)[0];
    const info = pick ? markets.get(pick.symbol) : undefined;
    if (pick && info) {
      const key = `${pick.symbol}|${hero.row.id}|${hero.row.at}`;
      let rungs = memo.get(key);
      if (!rungs) {
        if (memo.size > 64) memo.clear();
        rungs = ladderFor(info, hero.row);
        memo.set(key, rungs);
      }
      ladder = {
        symbol: pick.symbol,
        name: pick.name,
        logoUri: pick.logoUri,
        mark: pick.mark,
        maxLeverage: pick.maxLeverage,
        event: { title: hero.row.title, short: hero.row.short, at: hero.row.at, href: hero.href },
        rungs,
      };
    }
  }
  return { home, ladder };
}
