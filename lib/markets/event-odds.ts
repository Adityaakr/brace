/**
 * What the prediction market prices for one slate event: the Fed outcome
 * board, or the implied median of a jobs/CPI print, from live venue prices.
 */
import { midProb, type EventOdds, type EventOutcome } from "./types";
import type { EventContracts, SlateEventRef } from "./venue";

export function formatStrike(value: number, unit: string | null): string {
  if (unit === "jobs") {
    const k = value / 1000;
    return `${k >= 0 ? "" : "−"}${Math.abs(k) >= 10 ? Math.round(Math.abs(k)) : Math.abs(k).toFixed(1)}k jobs`;
  }
  if (unit === "%") return `${value.toFixed(1)}%`;
  return String(value);
}

const pct = (p: number) => (p >= 0.995 ? ">99%" : p < 0.005 ? "<1%" : `${Math.round(p * 100)}%`);

export function toEventOdds(ev: SlateEventRef, ec: EventContracts, fetchedAt: number): EventOdds {
  const base = {
    eventId: ev.id,
    eventKind: ev.kind,
    venue: ec.venue,
    venueEventTicker: ec.eventTicker,
    title: ec.title,
    closeTime: ec.contracts[0]?.closeTime ?? 0,
    url: ec.url,
    fetchedAt,
    unit: ec.unit,
  };
  if (ec.shape === "categorical") {
    const mids = ec.contracts.map((c) => Math.max(0, midProb(c)));
    const total = mids.reduce((a, b) => a + b, 0) || 1;
    const outcomes: EventOutcome[] = ec.contracts.map((c, i) => ({
      ticker: c.ticker,
      label: c.yesLabel,
      prob: mids[i] / total,
      yesBid: c.yesBid,
      yesAsk: c.yesAsk,
      volume: c.volume,
    }));
    const top = outcomes.reduce((a, b) => (b.prob > a.prob ? b : a), outcomes[0]);
    return { ...base, shape: "categorical", outcomes, headline: `${top.label} priced at ${pct(top.prob)}`, median: null };
  }
  // Ladder: P(value above strike), made non-increasing.
  let run = 1;
  const outcomes: EventOutcome[] = ec.contracts.map((c) => {
    run = Math.min(run, Math.max(0, midProb(c)));
    return {
      ticker: c.ticker,
      label: c.yesLabel,
      prob: run,
      yesBid: c.yesBid,
      yesAsk: c.yesAsk,
      volume: c.volume,
    };
  });
  const median = ladderMedian(
    ec.contracts.map((c, i) => ({ strike: c.strike.floor ?? 0, p: outcomes[i].prob })),
  );
  return {
    ...base,
    shape: "ladder",
    outcomes,
    median,
    headline: median === null ? "No consensus priced yet" : `Market median ${formatStrike(median, ec.unit)}`,
  };
}

/** Strike where P(above) crosses one half, linearly interpolated. */
export function ladderMedian(points: { strike: number; p: number }[]): number | null {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.p >= 0.5 && b.p <= 0.5) {
      if (a.p === b.p) return (a.strike + b.strike) / 2;
      return a.strike + ((a.p - 0.5) / (a.p - b.p)) * (b.strike - a.strike);
    }
  }
  return null;
}
