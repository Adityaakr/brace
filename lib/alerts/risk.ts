/**
 * Production risk function for alerts: the wallet's live Phoenix book and the
 * same closed-form liq-odds engine the wallet page uses.
 */
import { classifySymbol } from "@/config/models";
import { eventMoves } from "@/lib/events";
import { computeLiqOdds } from "@/lib/odds";
import { getAccount } from "@/lib/phoenix";
import type { EventDef } from "@/lib/types";
import { positionKey } from "@/lib/trade/seed";
import type { AlertLine } from "./types";

export async function walletRisk(wallet: string, event: EventDef): Promise<AlertLine[]> {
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
      ticketKey: positionKey(p),
    });
  }
  return lines;
}
