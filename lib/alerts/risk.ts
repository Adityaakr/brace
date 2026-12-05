/**
 * Production risk function for alerts: the wallet's live Phoenix book and the
 * same closed-form liq-odds engine the wallet page uses.
 */
import { classifySymbol, RELEASE_OFFSET_MINUTES } from "@/config/models";
import { eventMoves } from "@/lib/events";
import { computeLiqOdds, quietTouch } from "@/lib/odds";
import { getAccount } from "@/lib/phoenix";
import type { EventDef, Side } from "@/lib/types";
import { positionKey } from "@/lib/trade/seed";
import type { AlertLine } from "./types";

/**
 * Liq odds from `now` through the end of the event window: survive the quiet
 * stretch until the window opens (diffusion at the same vol), then the window
 * itself (diffusion plus the release jump). The two stretches are treated as
 * independent, which is exact for the diffusion and close for the jump.
 *
 * Hook: when lib/odds ships a hold-through figure of its own (the judge
 * plan's `holdThrough`), alerts should read that instead, so every surface
 * shows one number.
 */
export function holdOdds(distance: number, side: Side, annualVol: number, windowOdds: number, minutesBeforeWindow: number): number {
  const before = minutesBeforeWindow > 0 ? quietTouch(distance, side, annualVol, minutesBeforeWindow) : 0;
  return 1 - (1 - before) * (1 - windowOdds);
}

export async function walletRisk(wallet: string, event: EventDef, now = Date.now()): Promise<AlertLine[]> {
  const account = await getAccount(wallet);
  const minutesBefore = (event.releaseAt - RELEASE_OFFSET_MINUTES * 60_000 - now) / 60_000;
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
      hold: holdOdds(o.distance, p.side, o.inputs.annualVol, o.withEvent, minutesBefore),
      ticketKey: positionKey(p),
    });
  }
  return lines;
}
