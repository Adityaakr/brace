/**
 * Time helpers for the slate: wall-clock in the publisher's zone (ET), the
 * viewer's zone and IST (the builder's), plus countdowns. Intl formatters are
 * created once and reused (they are expensive to construct).
 */
const fmtCache = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = zone + JSON.stringify(opts);
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, ...opts });
    fmtCache.set(key, f);
  }
  return f;
}

/** "Fri Dec 4, 8:30 AM" in the given zone. */
export function wallClock(ms: number, zone: string): string {
  return formatter(zone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
}

/** Short zone label, e.g. "EST", "GMT+5:30". */
export function zoneLabel(ms: number, zone: string): string {
  const parts = formatter(zone, { timeZoneName: "short" }).formatToParts(ms);
  return parts.find((p) => p.type === "timeZoneName")?.value ?? zone;
}

/** The release time in ET, IST and UTC, for the event header. */
export function releaseTimes(ms: number) {
  return {
    et: `${wallClock(ms, "America/New_York")} ET`,
    ist: `${wallClock(ms, "Asia/Kolkata")} IST`,
    utc: `${wallClock(ms, "UTC")} UTC`,
  };
}

export interface Countdown {
  past: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** "2d 4h", "3h 12m", "4m 05s", "now". */
  label: string;
}

export function countdown(target: number, now: number): Countdown {
  const diff = target - now;
  const past = diff < 0;
  let s = Math.floor(Math.abs(diff) / 1000);
  const days = Math.floor(s / 86400);
  s -= days * 86400;
  const hours = Math.floor(s / 3600);
  s -= hours * 3600;
  const minutes = Math.floor(s / 60);
  const seconds = s - minutes * 60;
  let label: string;
  if (Math.abs(diff) < 1000) label = "now";
  else if (days > 0) label = `${days}d ${hours}h`;
  else if (hours > 0) label = `${hours}h ${minutes}m`;
  else label = `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return { past, days, hours, minutes, seconds, label };
}
