/**
 * Production risk function for alerts: the wallet's live Phoenix book and the
 * same liq-odds engine the wallet page uses. `hold` is the engine's own
 * hold-through figure (lib/odds holdThrough: from now to the window's end),
 * so an alert, the ticket and the odds API show one number.
 */
import { classifySymbol } from "@/config/models";
import { eventMoves } from "@/lib/events";
import { computeLiqOdds, holdThrough } from "@/lib/odds";
import { getAccount } from "@/lib/phoenix";
import type { EventDef } from "@/lib/types";
import { positionKey } from "@/lib/trade/seed";
import type { AlertLine } from "./types";

/** Monte Carlo paths for an alert's hold-through figure: plenty for a 0.5%-50% line, a few ms per position. */
export const ALERT_HOLD_PATHS = 8_000;

export async function walletRisk(wallet: string, event: EventDef, now = Date.now()): Promise<AlertLine[]> {
  const account = await getAccount(wallet);
  const lines: AlertLine[] = [];
  for (const p of account.positions) {
    if (!eventMoves(event, p, classifySymbol(p.symbol))) continue;
    const o = computeLiqOdds(p, event);
    lines.push({
      symbol: p.symbol,
      side: p.side,
      leverage: p.leverage,
      withEvent: o.withEvent,
      quiet: o.quiet,
      hold: holdThrough(p, event, [event], now, { paths: ALERT_HOLD_PATHS }).touch,
      ticketKey: positionKey(p),
    });
  }
  return lines;
}
