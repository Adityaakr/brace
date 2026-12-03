/**
 * Calendar helpers in US Eastern time, which is how Kalshi names its tickers
 * (KXSOLD-26DEC0409 = Dec 4 2026, 9am ET; KXFEDDECISION-26DEC = December 2026).
 */

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

const etParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

export interface EtTime {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function toEt(ms: number): EtTime {
  const out: Record<string, number> = {};
  for (const p of etParts.formatToParts(new Date(ms))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return { year: out.year, month: out.month, day: out.day, hour: out.hour % 24, minute: out.minute };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "26DEC" for the ET month containing `ms`, shifted by `monthOffset`. */
export function yyMon(ms: number, monthOffset = 0): string {
  const t = toEt(ms);
  const m0 = t.month - 1 + monthOffset;
  const year = t.year + Math.floor(m0 / 12);
  const month = ((m0 % 12) + 12) % 12;
  return `${pad(year % 100)}${MONTHS[month]}`;
}

/** "26DEC0409": ET date and hour. */
export function yyMonDdHh(year: number, month: number, day: number, hour: number): string {
  return `${pad(year % 100)}${MONTHS[month - 1]}${pad(day)}${pad(hour)}`;
}

/** Last calendar day of an ET month, e.g. "26DEC31". */
export function yyMonLastDay(ms: number): string {
  const t = toEt(ms);
  const last = new Date(Date.UTC(t.year, t.month, 0)).getUTCDate();
  return `${pad(t.year % 100)}${MONTHS[t.month - 1]}${pad(last)}`;
}

/**
 * The first top-of-hour ET strictly after `ms` (or at it, when `ms` is on the
 * hour), as ET calendar fields. Uses UTC arithmetic so DST is handled by Intl.
 */
export function nextEtHour(ms: number): EtTime & { at: number } {
  const hourMs = 3_600_000;
  const at = Math.ceil(ms / hourMs) * hourMs;
  return { ...toEt(at), at };
}
