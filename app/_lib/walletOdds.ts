/**
 * A wallet's liq odds for the embed card and the Blink: Phoenix positions
 * through the next release that moves each one (the position cards' numbers),
 * plus Jupiter Perps read-only. One Phoenix read (lib/phoenix's 15 s cache),
 * one Jupiter read (lib/venues' 15 s cache), markets from their own cache.
 */
import { classifySymbol } from "@/config/models";
import { MACRO_EVENTS } from "@/lib/events";
import { getAccount } from "@/lib/phoenix";
import { getMarkets } from "@/lib/phoenix/markets";
import type { RiskEvent } from "@/lib/terminal/risk";
import type { AssetClass } from "@/lib/types";
import { portfolio } from "@/lib/venues";
import { priceBook } from "@/lib/venues/odds";
import { byHold, phoenixLines, venueLines, type WalletOdds } from "./blink";
import { liveEvents } from "./live";

/** The releases positions are priced through and each market's asset class, as the position cards use them. */
export async function riskContext(now: number): Promise<{ events: RiskEvent[]; classOf: (symbol: string) => AssetClass }> {
  const markets = await getMarkets().catch(() => null);
  return {
    events: liveEvents(now, markets?.values() ?? [], { back: 1 / 24, ahead: 30 }),
    classOf: (s: string) => classifySymbol(s, markets?.get(s)?.assetClass),
  };
}

export async function walletOdds(address: string, now: number, opts: { jupiter?: boolean } = {}): Promise<WalletOdds> {
  const [account, ctx, jup] = await Promise.all([
    getAccount(address).catch((e: unknown): "none" | "down" => (isNotFound(e) ? "none" : "down")),
    riskContext(now),
    opts.jupiter === false
      ? Promise.resolve(null)
      : portfolio(address, { venues: ["jupiter-perps"] })
          .then((p) => p.venues[0] ?? null)
          .catch(() => null),
  ]);
  const phoenix: WalletOdds["phoenix"] = typeof account === "string" ? account : account.empty ? "none" : "ok";
  const lines = [
    ...(typeof account === "string" ? [] : phoenixLines(account, ctx.events, ctx.classOf, now)),
    ...(jup && !jup.error ? venueLines(priceBook(jup.positions, MACRO_EVENTS, now)) : []),
  ].sort(byHold);
  return { address, owner: typeof account === "string" || account.empty ? null : account.authority, asOf: now, phoenix, lines };
}

function isNotFound(e: unknown): boolean {
  return typeof e === "object" && e !== null && "status" in e && (e as { status: unknown }).status === 404;
}
