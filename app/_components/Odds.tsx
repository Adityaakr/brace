import { BAND_LABEL, band, cssPct, fmtMultiple, fmtProb } from "../_lib/format";
import s from "./Odds.module.css";

/** Log scale, 0.001% .. 100%, so a 0.06% quiet window and a 9.4% event both stay visible. */
export function logPos(p: number): number {
  if (p <= 0) return 0;
  const x = (Math.log10(p) + 5) / 5;
  return Math.min(1, Math.max(0.015, x));
}

export function OddsFigure({ p, size = "md", label }: { p: number; size?: "sm" | "md" | "lg" | "xl"; label?: string }) {
  const b = band(p);
  return (
    <span className={`${s.figure} ${s[size]}`} data-band-text={b}>
      <span className={size === "sm" || size === "md" ? "num" : s.big}>{fmtProb(p)}</span>
      {label ? <span className="sr-only"> {label}</span> : null}
    </span>
  );
}

export function BandChip({ p }: { p: number }) {
  const b = band(p);
  return (
    <span className="chip chip-dot" data-band={b}>
      {BAND_LABEL[b]}
    </span>
  );
}

export function OddsCompare({ withEvent, quiet, eventLabel }: { withEvent: number; quiet: number; eventLabel: string }) {
  const mult = fmtMultiple(withEvent, quiet);
  return (
    <div className={s.compare}>
      <Bar label={`With the ${eventLabel}`} p={withEvent} strong />
      <Bar label="Same window, quiet day" p={quiet} />
      {mult ? (
        <p className={s.mult}>
          <span className="num">{mult}</span> the risk of a quiet window
        </p>
      ) : null}
    </div>
  );
}

function Bar({ label, p, strong }: { label: string; p: number; strong?: boolean }) {
  const b = band(p);
  return (
    <div className={s.barRow}>
      <span className={s.barLabel}>{label}</span>
      <span className={s.track} aria-hidden="true">
        <span className={s.fill} data-band={b} data-strong={strong ? "" : undefined} style={{ width: cssPct(logPos(p)) }} />
      </span>
      <span className={`num ${s.barVal}`} data-band-text={strong ? b : undefined}>
        {fmtProb(p)}
      </span>
    </div>
  );
}

/** Compact sparkline-sized pair for list rows. */
export function OddsPair({ withEvent, quiet }: { withEvent: number; quiet: number }) {
  return (
    <span className={s.pair}>
      <OddsFigure p={withEvent} size="sm" />
      <span className={s.vs}>vs</span>
      <span className="num faint">{fmtProb(quiet)}</span>
    </span>
  );
}

export function ModeledBadge({ title = "Modeled, not market-implied. See inputs." }: { title?: string }) {
  return (
    <span className="badge-modeled" title={title}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M1 8.5 3.5 5l2 2L9 1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
      Modeled
    </span>
  );
}
