/**
 * Brace AI's data, wired to the same cached readers the pages use, so an
 * assistant answer costs no more upstream calls than a page view: markets
 * (15 s), calendar (5 min), crowd odds (60 s, shared across visitors),
 * a wallet's state (15 s per wallet). Every reader is read-only.
 */
import { classifySymbol } from "@/config/models";
import { rowMoves, type CalendarRow } from "@/lib/calendar";
import { cachedCalendar } from "@/lib/calendar/cached";
import type { AiData, BookFacts, EventDetail } from "@/lib/ai/tools";
import { hypotheticalOdds } from "@/lib/ai/odds";
import { computeLiqOdds, liqDistance, liquidationPrice, marginStateOf } from "@/lib/odds";
import { getAccount, getMarkets, type MarketInfo } from "@/lib/phoenix";
import { getMarketsView, type MarketRow } from "./catalog";
import { world } from "@/lib/world/client";
import { crowdFor } from "./crowd";
import { getEventDef, hasReceipt } from "./data";
import { historyRead } from "./eventinsight";
import { impactLines, resolveRow } from "./eventpage";
import { defForRow, movedMarkets } from "./eventrisk";

const DAY = 86_400_000;

/** The next row inside `days` that moves `symbol` (medium or high impact), soonest first. */
function nextRowFor(rows: CalendarRow[], symbol: string, now: number): CalendarRow | null {
  return rows.find((r) => r.at > now - 30 * 60_000 && r.impact !== "low" && rowMoves(r, symbol)) ?? null;
}

export function aiData(now: number, book: string | null): AiData {
  let marketsP: Promise<MarketRow[]> | null = null;
  const markets = () => (marketsP ??= getMarketsView(now).then((v) => v.rows).catch(() => [] as MarketRow[]));
  const info = () => getMarkets().catch(() => new Map<string, MarketInfo>());
  const calendar = (from: number, to: number) => cachedCalendar({ from, to }).catch(() => [] as CalendarRow[]);

  return {
    calendar,
    markets,

    async event(id): Promise<EventDetail | null> {
      const found = await resolveRow(id, now).catch(() => null);
      if (!found) return null;
      const { row, rows } = found;
      const slateId = row.eventId ?? (await getEventDef(row.id))?.id ?? null;
      const [ms, mi, crowd, receipt] = await Promise.all([
        markets(),
        info(),
        row.crowdKey ? crowdFor(row.crowdKey) : Promise.resolve(null),
        slateId && row.at < now ? hasReceipt(slateId).catch(() => false) : Promise.resolve(false),
      ]);
      const moved = movedMarkets(row, ms);
      const day = new Date(row.at).toISOString().slice(0, 10);
      return {
        row,
        crowd,
        impact: impactLines(row, ms, mi),
        marketsMoved: moved.length,
        oiMovedUsd: moved.reduce((a, m) => a + m.oiUsd, 0),
        receipt,
        sameDay: rows.filter((r) => r.id !== row.id && new Date(r.at).toISOString().slice(0, 10) === day && r.impact !== "low"),
        history: historyRead(row),
      };
    },

    crowd: (key) => crowdFor(key),
    world: async (asset) => {
      const w = world();
      if (!w.configured) return null;
      try {
        return await w.rounds(asset);
      } catch {
        return null;
      }
    },

    async odds({ symbol, side, leverage, eventId }) {
      const mi = (await info()).get(symbol);
      if (!mi) return { error: `No Phoenix market ${symbol}.` };
      let row: CalendarRow | null = null;
      if (eventId) {
        row = (await resolveRow(eventId, now).catch(() => null))?.row ?? null;
        if (!row) return { error: `No event with id ${eventId}.` };
      } else {
        row = nextRowFor(await calendar(now - 30 * 60_000, now + 30 * DAY), symbol, now);
      }
      return hypotheticalOdds({ ...mi, assetClass: mi.assetClass ?? classifySymbol(mi.symbol) }, side, leverage, row ? defForRow(row) : null);
    },

    async book(): Promise<BookFacts | null> {
      if (!book) return null;
      const [account, rows] = await Promise.all([getAccount(book), calendar(now - 30 * 60_000, now + 14 * DAY)]);
      return {
        address: account.authority,
        equityUsd: account.cross?.equity ?? null,
        positions: account.positions.map((p) => {
          const row = nextRowFor(rows, p.symbol, now);
          const q = row ? computeLiqOdds(p, defForRow(row), { assetClass: classifySymbol(p.symbol) }) : null;
          const distance = q?.distance ?? liqDistance(marginStateOf(p));
          const liq = q?.liquidationPrice ?? liquidationPrice(p.markPrice, p.side, distance);
          return {
            symbol: p.symbol,
            side: p.side,
            size: p.size,
            notionalUsd: p.notional,
            entryPrice: p.entryPrice,
            markPrice: p.markPrice,
            leverage: p.leverage,
            marginMode: p.marginMode,
            unrealizedPnlUsd: p.unrealizedPnl,
            liquidationPrice: Number.isFinite(liq) && liq > 0 ? liq : p.phoenixLiquidationPrice,
            distanceToLiq: distance,
            next: row && q ? { id: row.eventId ?? row.id, title: row.title, at: row.at, withEvent: q.withEvent, quiet: q.quiet } : null,
          };
        }),
      };
    },
  };
}
