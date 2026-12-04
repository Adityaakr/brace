/** Terminal number formatting: fixed decimals per market so columns never jitter. */

/** Price decimals for a market at `price` (the same rule as fmtPrice, stable per market). */
export function priceDecimals(price: number | null | undefined): number {
  const a = Math.abs(price ?? 0);
  if (!(a > 0)) return 2;
  if (a >= 10_000) return 1;
  if (a >= 1_000) return 2;
  if (a >= 10) return 3;
  if (a >= 1) return 4;
  return 5;
}

/** Decimals of one price tick on Phoenix (SOL: 0.01 → 2), or null when the tick size is unknown. */
export function tickDecimals(spec: { tickSize: number; baseLotsDecimals: number }): number | null {
  if (!(spec.tickSize > 0)) return null;
  const d = spec.baseLotsDecimals;
  const tick = d >= 0 ? (spec.tickSize * 10 ** d) / 1e6 : spec.tickSize / (10 ** -d * 1e6);
  if (!(tick > 0)) return null;
  return Math.min(8, Math.max(0, Math.ceil(-Math.log10(tick) - 1e-9)));
}

const nf = new Map<string, Intl.NumberFormat>();
function fmt(min: number, max = min): Intl.NumberFormat {
  const k = `${min}:${max}`;
  let f = nf.get(k);
  if (!f) {
    f = new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
    nf.set(k, f);
  }
  return f;
}

export function px(v: number | null | undefined, decimals: number): string {
  return v === null || v === undefined || !Number.isFinite(v) ? "—" : fmt(decimals).format(v);
}

/** Base size: up to the lot precision, trailing zeros kept for alignment. */
export function qty(v: number, decimals: number): string {
  return Number.isFinite(v) ? fmt(decimals).format(v) : "—";
}

export function usd(v: number | null | undefined, cents = true): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const s = fmt(cents ? 2 : 0).format(Math.abs(v));
  return `${v < 0 && Math.abs(v) >= (cents ? 0.005 : 0.5) ? "−" : ""}$${s}`;
}

/** Signed dollars; a figure that rounds to zero carries no sign (never "−$0.00"). */
export function signedUsd(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const zero = Math.abs(v) < 0.005;
  return `${zero ? "" : v > 0 ? "+" : "−"}$${fmt(2).format(Math.abs(v))}`;
}

export function compactUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const [n, u] = a >= 1e9 ? [a / 1e9, "B"] : a >= 1e6 ? [a / 1e6, "M"] : a >= 1e3 ? [a / 1e3, "K"] : [a, ""];
  return `$${fmt(n >= 100 || !u ? 0 : 2).format(n)}${u}`;
}

export function signedPct(f: number | null | undefined, digits = 2): string {
  if (f === null || f === undefined || !Number.isFinite(f)) return "—";
  const zero = Math.abs(f) * 100 < 0.5 * 10 ** -digits;
  return `${zero ? "" : f > 0 ? "+" : "−"}${fmt(digits).format(Math.abs(f) * 100)}%`;
}

/** Funding as a percent with enough digits for hourly rates (0.0012%). */
export function fundingPct(f: number | null | undefined): string {
  if (f === null || f === undefined || !Number.isFinite(f)) return "—";
  return `${f >= 0 ? "+" : "−"}${fmt(4).format(Math.abs(f) * 100)}%`;
}

/** mm:ss to the next hour (Phoenix funds hourly). */
export function toNextHour(now: number): string {
  const ms = 3_600_000 - (now % 3_600_000);
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** "in 2h 14m", "in 3d 4h", "live", "12m ago". */
export function relTime(at: number, now: number): string {
  const d = at - now;
  const a = Math.abs(d);
  const m = Math.floor(a / 60_000);
  const h = Math.floor(m / 60);
  const days = Math.floor(h / 24);
  const body = days >= 1 ? `${days}d ${h % 24}h` : h >= 1 ? `${h}h ${m % 60}m` : `${Math.max(1, m)}m`;
  if (d >= 0) return `in ${body}`;
  return a < 60 * 60_000 ? "live" : `${body} ago`;
}

export function clock(at: number): string {
  return new Date(at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function dayTime(at: number): string {
  return new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function shortSig(sig: string): string {
  return sig.length > 12 ? `${sig.slice(0, 5)}…${sig.slice(-4)}` : sig;
}
