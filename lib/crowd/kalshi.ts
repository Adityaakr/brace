/**
 * Kalshi as a crowd source, reusing lib/markets' KalshiProvider (its cache,
 * breaker and ticker guessing). Only consulted when KALSHI_PUBLIC_DISPLAY is
 * on: see config.ts and docs/DATA.md for why that switch exists.
 */
import { toEventOdds } from "@/lib/markets/event-odds";
import type { Meter } from "@/lib/markets/metrics";
import type { SlateEventRef, VenueProvider } from "@/lib/markets/venue";
import type { CatalogEntry } from "./catalog";
import { bucketsHeadline, categoricalHeadline, pct } from "./shape";
import type { CrowdMarket } from "./types";

/** The next calendar event of a kind, so a Kalshi ticker can be derived from it. */
export type EventResolver = (kind: "jobs" | "cpi" | "fomc") => SlateEventRef | null;

export class KalshiCrowdSource {
  constructor(
    private readonly provider: Pick<VenueProvider, "eventContracts">,
    private readonly resolve: EventResolver,
    private readonly now: () => number = Date.now,
  ) {}

  async read(entry: CatalogEntry, meter?: Meter): Promise<CrowdMarket[]> {
    if (!entry.kalshi) return [];
    const ev = this.resolve(entry.kalshi.kind);
    if (!ev) return [];
    const ec = await this.provider.eventContracts(ev, meter);
    if (!ec || !ec.contracts.length) return [];
    const asOf = this.now();
    const odds = toEventOdds(ev, ec, asOf);
    // Kalshi's jobs and CPI events are "above strike" ladders; Brace shows them as such.
    const outcomes = odds.outcomes.map((o) => ({ label: o.label, prob: o.prob, bid: o.yesBid || null, ask: o.yesAsk || null, ref: o.ticker }));
    const volume = odds.outcomes.reduce((a, o) => a + (o.volume || 0), 0);
    const headline =
      odds.shape === "categorical"
        ? categoricalHeadline(outcomes)
        : odds.median !== null
          ? odds.headline
          : outcomes.length
            ? `${outcomes[0].label} ${pct(outcomes[0].prob)}`
            : bucketsHeadline(outcomes);
    return [
      {
        id: `kalshi:${odds.venueEventTicker}`,
        source: "kalshi",
        topic: entry.topic,
        key: entry.key,
        title: entry.title,
        // Ladder strikes are not exclusive; present them as independent "above K" questions.
        shape: odds.shape === "categorical" ? "categorical" : "binary",
        outcomes,
        headline,
        volumeUsd: volume || null,
        closesAt: odds.closeTime || null,
        url: odds.url,
        ...(entry.calendarKind ? { calendarKind: entry.calendarKind } : {}),
        asOf,
      },
    ];
  }
}
