import { isAddress } from "@/lib/phoenix/address";
import type { Band } from "./model";

/**
 * Formatting is hot on the wallet page (every cell of every table), so the
 * Intl formatters are built once at module load instead of per call.
 */
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 });
const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });

export function fmtUsd(v: number, opts: { cents?: boolean; sign?: boolean } = {}): string {
  const abs = Math.abs(v);
  const cents = opts.cents || abs < 100;
  const body = (cents ? usd2 : usd0).format(abs);
  // A sign on a figure that rounds to zero ("−$0.00") reads as a loss that is not there.
  if (abs < (cents ? 0.005 : 0.5)) return body;
  if (v < 0) return `−${body}`;
  return opts.sign && v > 0 ? `+${body}` : body;
}

export function fmtUsdCompact(v: number): string {
  // Compact notation only pays off from $1K; below that, whole dollars (cents under $10).
  const abs = Math.abs(v);
  if (abs >= 1000) return compact.format(v);
  return `${v < 0 ? "−" : ""}$${abs < 10 ? abs.toFixed(2) : Math.round(abs)}`;
}

/** "1 position", "3 positions". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/** Prices: more decimals for small prices so SOL at 65.43 and BTC at 91,000 both read well. */
export function fmtPrice(v: number): string {
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 2 : abs >= 1 ? 3 : 5;
  return v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/**
 * Round axis ticks inside [lo, hi]: steps of 1, 2, 2.5 or 5 × 10^k, about
 * `count` of them, so a chart labels 60, 70, 80, 90 rather than 59.052,
 * 75.155, 91.259. Each tick comes with its label, to the step's precision.
 */
export function niceTicks(lo: number, hi: number, count = 4): { value: number; label: string }[] {
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  const raw = (hi - lo) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  // The round step whose tick count lands closest to `count` (ties: the larger step).
  const steps = [0.5, 1, 2, 2.5, 5, 10, 20].map((m) => m * mag);
  const n = (s: number) => Math.floor(hi / s + 1e-9) - Math.ceil(lo / s - 1e-9) + 1;
  const step = steps.filter((s) => n(s) >= 2).reduce((best, s) => (Math.abs(n(s) - count) <= Math.abs(n(best) - count) ? s : best), steps[steps.length - 1]);
  // As many decimals as the step itself has (2.5 → 1, 0.005 → 3, 20 → 0).
  const decimals = (String(Number(step.toPrecision(6))).split(".")[1] ?? "").length;
  const out: { value: number; label: string }[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    const value = Number(v.toFixed(decimals + 2));
    out.push({ value, label: value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) });
  }
  return out;
}

export function fmtNum(v: number): string {
  return num.format(v);
}

/**
 * Probabilities: never print "0%" (a modeled chance that rounds to zero is
 * "<0.01%"), and keep two significant figures in the tails, where traders
 * actually live. An observed share of exactly none is the caller's to word.
 */
export function fmtProb(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return "<0.01%";
  if (p >= 1) return "100%";
  const pct = p * 100;
  if (pct < 0.01) return "<0.01%";
  if (pct < 1) return `${pct.toPrecision(pct < 0.1 ? 1 : 2).replace(/\.?0+$/, "")}%`;
  if (pct < 10) return `${pct.toFixed(1)}%`;
  if (pct > 99.5) return ">99%";
  return `${Math.round(pct)}%`;
}

/** Brier score: one format everywhere, three decimals. */
export function fmtBrier(b: number | null | undefined): string {
  return b === null || b === undefined || !Number.isFinite(b) ? "—" : b.toFixed(3);
}

/** Signed percent move, e.g. +1.8% / −3.06%. */
export function fmtMove(f: number, digits = 2): string {
  const pct = (Math.abs(f) * 100).toFixed(digits).replace(/\.?0+$/, "");
  if (f > 0) return `+${pct}%`;
  if (f < 0) return `−${pct}%`;
  return "0%";
}

/** True when a long's liquidation sits at or below zero: no price move can reach it. */
export function unreachable(side: "long" | "short", distance: number): boolean {
  return side === "long" && distance >= 1;
}

/**
 * The move to liquidation, signed by direction. Over-collateralised longs
 * (liq price at or below zero) read "none"; absurd short distances cap at
 * ">+999%" rather than printing five-digit percentages.
 */
export function fmtLiqMove(side: "long" | "short", distance: number): string {
  if (unreachable(side, distance)) return "none";
  if (distance > 9.99) return side === "long" ? "−>999%" : ">+999%";
  return fmtMove(side === "long" ? -distance : distance, distance >= 1 ? 0 : 2);
}

/** CSS percentage with two decimals: style attributes ship in HTML and the RSC payload, so trim them. */
export function cssPct(f: number): string {
  return `${Math.round(f * 10000) / 100}%`;
}

export function fmtPct(f: number, digits = 1): string {
  return `${(f * 100).toFixed(digits)}%`;
}

export function fmtLev(l: number): string {
  return `${l >= 10 ? Math.round(l) : l.toFixed(1).replace(/\.0$/, "")}x`;
}

/** How many times riskier the event window is than the quiet one. */
export function fmtMultiple(withEvent: number, quiet: number): string | null {
  // Below 0.01% both sides print as "<0.01%"; a multiple between them would mislead.
  if (quiet <= 0 || withEvent < 0.0001) return null;
  const x = withEvent / quiet;
  if (x < 1.15) return null;
  if (x >= 1000) return ">1000×";
  return `${x >= 10 ? Math.round(x) : x.toFixed(1)}×`;
}

/** Bands are deliberately coarse; each carries a word so colour is never the only cue. */
export function band(p: number): Band {
  if (p >= 0.25) return "critical";
  if (p >= 0.05) return "danger";
  if (p >= 0.01) return "watch";
  return "calm";
}

export const BAND_LABEL: Record<Band, string> = {
  calm: "Low",
  watch: "Watch",
  danger: "High",
  critical: "Severe",
};

export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

/** Pull a Solana address out of anything pasted: a bare key, an explorer URL, a phoenix.trade link. */
export function extractAddress(input: string): string | null {
  const candidates: string[] = [input.trim(), ...(input.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g) ?? [])];
  return candidates.find((c) => isAddress(c)) ?? null;
}

const TZ_ET = "America/New_York";
const TZ_IST = "Asia/Kolkata";

/**
 * Constructing an Intl.DateTimeFormat costs ~15 µs (it loads tz + locale
 * data); formatting with one costs ~1 µs. A slate row needs six zoned
 * strings, so formatters are built once per (zone, options) and reused.
 */
const dtf = new Map<string, Intl.DateTimeFormat>();
function fmtIn(iso: string, timeZone: string, opts: Intl.DateTimeFormatOptions): string {
  const key = `${timeZone}|${opts.weekday ?? ""}|${opts.month ?? ""}|${opts.day ?? ""}|${opts.hour ?? ""}|${opts.minute ?? ""}`;
  let f = dtf.get(key);
  if (!f) dtf.set(key, (f = new Intl.DateTimeFormat("en-US", { timeZone, ...opts })));
  return f.format(Date.parse(iso));
}

export function fmtEt(iso: string): string {
  return `${fmtIn(iso, TZ_ET, { hour: "numeric", minute: "2-digit" })} ET`;
}
export function fmtIst(iso: string): string {
  return `${fmtIn(iso, TZ_IST, { hour: "numeric", minute: "2-digit" })} IST`;
}
export function fmtDayEt(iso: string): string {
  return fmtIn(iso, TZ_ET, { weekday: "short", month: "short", day: "numeric" });
}
export function fmtDowEt(iso: string): string {
  return fmtIn(iso, TZ_ET, { weekday: "short" });
}
export function fmtDateNumEt(iso: string): string {
  return fmtIn(iso, TZ_ET, { day: "numeric" });
}
export function fmtMonEt(iso: string): string {
  return fmtIn(iso, TZ_ET, { month: "short" });
}

/** Countdown text shared by the server render and the client ticker. */
export function countdownParts(ms: number): { d: number; h: number; m: number; s: number; past: boolean } {
  const past = ms < 0;
  let t = Math.floor(Math.abs(ms) / 1000);
  const d = Math.floor(t / 86400);
  t -= d * 86400;
  const h = Math.floor(t / 3600);
  t -= h * 3600;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return { d, h, m, s, past };
}

const p2 = (n: number) => (n < 10 ? `0${n}` : String(n));

export function fmtCountdown(ms: number): string {
  const { d, h, m, s, past } = countdownParts(ms);
  const body = d > 0 ? `${d}d ${p2(h)}:${p2(m)}:${p2(s)}` : `${p2(h)}:${p2(m)}:${p2(s)}`;
  return past ? `+${body}` : body;
}

export function fmtAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
