import type { SlateEvent } from "../_lib/model";
import s from "./Impact.module.css";

/**
 * The economic calendar's impact marker (Forex Factory, Investing.com): three
 * bars, lit by level, with the level in words for screen readers and on hover.
 * A scheduled macro release moves every perp on the venue (high); an earnings
 * print moves one equity perp (medium).
 */
export function Impact({ kind }: { kind: SlateEvent["kind"] }) {
  const high = kind !== "earnings" && kind !== "other";
  const label = high ? "High impact: a macro release that moves every perp" : "Medium impact: moves one perp";
  return (
    <span className={s.impact} data-level={high ? "3" : "2"} title={label} role="img" aria-label={label}>
      <i />
      <i />
      <i />
    </span>
  );
}

/** The asset this release moves most and its modeled 1σ move in the hour after, e.g. ["ETH", 0.022]. */
export function typicalMove(e: Pick<SlateEvent, "jumpSd">): [string, number] | null {
  let best: [string, number] | null = null;
  for (const [sym, sd] of Object.entries(e.jumpSd)) if (sd > 0 && (!best || sd > best[1])) best = [sym, sd];
  return best;
}
