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
import { portfolio } from "@/lib/venues";
import { priceBook } from "@/lib/venues/odds";
import { byHold, phoenixLines, venueLines, type WalletOdds } from "./blink";
import { liveEvents } from "./live";

export async function walletOdds(address: string, now: number, opts: { jupiter?: boolean } = {}): Promise<WalletOdds> {
  const [account, markets, jup] = await Promise.all([
    getAccount(address).catch((e: unknown): "none" | "down" => (isNotFound(e) ? "none" : "down")),
    getMarkets().catch(() => null),
    opts.jupiter === false
      ? Promise.resolve(null)
      : portfolio(address, { venues: ["jupiter-perps"] })
          .then((p) => p.venues[0] ?? null)
          .catch(() => null),
  ]);
  const events = liveEvents(now, markets?.values() ?? [], { back: 1 / 24, ahead: 30 });
  const classOf = (s: string) => classifySymbol(s, markets?.get(s)?.assetClass);
  const phoenix: WalletOdds["phoenix"] = typeof account === "string" ? account : account.empty ? "none" : "ok";
  const lines = [
    ...(typeof account === "string" ? [] : phoenixLines(account, events, classOf, now)),
    ...(jup && !jup.error ? venueLines(priceBook(jup.positions, MACRO_EVENTS, now)) : []),
  ].sort(byHold);
  return { address, asOf: now, phoenix, lines };
}

function isNotFound(e: unknown): boolean {
  return typeof e === "object" && e !== null && "status" in e && (e as { status: unknown }).status === 404;
}
