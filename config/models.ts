/**
 * Brace model configuration: the one place that holds volatility and
 * release-jump assumptions. Every number here is shown to the user next to the
 * odds it produced ("modeled, inputs visible").
 *
 * Units: annual volatility as a fraction (365-day, 24/7 year); jump sizes as
 * the standard deviation of the log move at the release, as a fraction.
 */
import type { AssetClass, EventKind } from "@/lib/types";
import type { JumpComponent } from "@/lib/odds/touch";
import { eventBetaTable, measuredBeta } from "@/lib/reactions";

/**
 * The odds model's version, printed on every API answer, ticket and receipt.
 *  - 1.0.0 (Dec 1–4): Gaussian diffusion at config vol, the brief's release
 *    jumps, 90-minute window only.
 *  - 2.0.0 (Dec 5): live EWMA vol from Phoenix 1-minute marks, Student-t(4)
 *    diffusion at the same variance, release jumps fitted per market and
 *    event kind from the 2026 backtest with a floor, hold-through odds
 *    (now → end of the window) by seeded Monte Carlo, and the crowd's touch
 *    odds beside the model's.
 *  - 2.1.0 (Dec 5): fitted release jumps × 1.3 (TOUCH_JUMP_FACTOR). The fit
 *    measured close-to-close moves; touches come from the overshoot inside
 *    the window. Two years of Binance releases went from 102 touches against
 *    68.5 expected (ratio 1.49) to 92.2 (1.11); Phoenix marks from 1.20 to
 *    0.92 (docs/BACKTEST.md).
 */
export const MODEL_VERSION = "2.1.0";

/** Brief defaults; the acceptance test is pinned to these. */
export const SOL_VOL = 0.7;
export const BTC_VOL = 0.45;

/**
 * Per-asset annual volatility. SOL and BTC use the brief's defaults. Every
 * other market is its realized 30-day volatility from Phoenix hourly mark
 * candles as of 2026-12-03 (scripts/realized-vols.mjs), rounded to 1%.
 * For reference the same run measured SOL at 76% and BTC at 63%.
 */
export const ASSET_VOL: Record<string, number> = {
  SOL: SOL_VOL,
  BTC: BTC_VOL,
  "AAVE": 0.87,
  "AERO": 0.98,
  "AMAT": 0.91,
  "AMZN": 0.49,
  "ARB": 0.94,
  "AVAX": 0.82,
  "AVGO": 0.73,
  "BNB": 0.57,
  "CHIP": 1.25,
  "COPPER": 0.35,
  "CRDO": 0.46,
  "CRM": 0.38,
  "CRV": 0.91,
  "CRWV": 1.57,
  "CSCO": 0.34,
  "DELL": 1.13,
  "ENA": 1.08,
  "ETH": 0.73,
  "FARTCOIN": 1.01,
  "FIL": 0.94,
  "GBPUSD": 0.05,
  "GOLD": 0.3,
  "HOOD": 0.8,
  "HYPE": 0.92,
  "IBM": 0.34,
  "INTC": 0.95,
  "JTO": 1.01,
  "KLAC": 0.92,
  "kPEPE": 1.05,
  "kSHIB": 0.67,
  "LINK": 0.76,
  "LLY": 0.34,
  "MEGA": 1.17,
  "MET": 1.08,
  "META": 0.48,
  "MON": 1.47,
  "MORPHO": 0.8,
  "MRNA": 1.01,
  "MSFT": 0.4,
  "MSTR": 1.01,
  "NEAR": 1.15,
  "NET": 1.01,
  "NFLX": 0.31,
  "ORCA": 0.92,
  "PEARL": 1.06,
  "PONS": 1.73,
  "PUMP": 1.16,
  "QQQ": 0.38,
  "RAY": 0.98,
  "SHAZ": 0.4,
  "SKHY": 1.01,
  "SNDK": 0.81,
  "SOXL": 0.46,
  "SPCX": 0.75,
  "SPY": 0.24,
  "SUI": 0.86,
  "TRX": 0.22,
  "TSM": 0.73,
  "TXN": 0.63,
  "USDJPY": 0.05,
  "VIRTUAL": 0.92,
  "WLD": 0.96,
  "WTIOIL": 0.44,
  "XLM": 0.73,
  "XPL": 0.95,
  "ZRO": 1.25,
};

/** Fallback vol when a market is not in ASSET_VOL. */
export const CLASS_VOL: Record<AssetClass, number> = {
  crypto: 0.9,
  equities: 0.45,
  commodities: 0.3,
  fx: 0.08,
  other: 0.6,
};

/**
 * Release-jump size (SD of the log move at the print) for the reference asset
 * of each class, by event kind. Crypto is quoted for BTC: the brief's 1.2%,
 * which scales to 1.8% for SOL (SOL moves ~1.5x BTC on prints). Other assets
 * scale by their vol relative to the class reference (see jumpSdFor).
 *
 *  - cpi / jobs: the instant prints; calibrated from "one CPI print in four
 *    moves BTC more than 1.4% within the hour".
 *  - fomc: the 2:00pm decision is mostly priced; the surprise comes from the
 *    statement and the 2:30pm press conference, so the 90-minute window holds
 *    two smaller shocks. Modeled as one jump of slightly smaller SD.
 *  - pce / gdp: second-tier prints, about half the CPI move.
 *  - earnings: single-stock reaction; applies only to that symbol.
 */
export const EVENT_JUMP: Record<EventKind, Record<AssetClass, number>> = {
  cpi: { crypto: 0.012, equities: 0.008, commodities: 0.006, fx: 0.004, other: 0.008 },
  jobs: { crypto: 0.012, equities: 0.008, commodities: 0.006, fx: 0.004, other: 0.008 },
  fomc: { crypto: 0.011, equities: 0.007, commodities: 0.005, fx: 0.004, other: 0.007 },
  "fomc-presser": { crypto: 0.008, equities: 0.005, commodities: 0.004, fx: 0.003, other: 0.005 },
  pce: { crypto: 0.006, equities: 0.004, commodities: 0.003, fx: 0.002, other: 0.004 },
  gdp: { crypto: 0.005, equities: 0.004, commodities: 0.003, fx: 0.002, other: 0.004 },
  earnings: { crypto: 0, equities: 0.06, commodities: 0, fx: 0, other: 0 },
  other: { crypto: 0.006, equities: 0.004, commodities: 0.003, fx: 0.002, other: 0.004 },
};

/** Vol of each class's reference asset, used to scale jumps to other assets. */
export const CLASS_REF_VOL: Record<AssetClass, number> = {
  crypto: BTC_VOL,
  equities: 0.45,
  commodities: 0.3,
  fx: 0.08,
  other: 0.6,
};

/**
 * Explicit jump multipliers versus the class reference. SOL moves ~1.5x BTC
 * on prints (brief), giving the 1.8% SOL default for CPI and jobs.
 */
export const JUMP_BETA: Record<string, number> = { BTC: 1, SOL: 1.5 };

/**
 * Measured per-event, per-asset multipliers versus BTC (lib/reactions: median
 * hour excursion after 15–22 releases each of CPI, jobs, Fed, PPI and PCE,
 * Binance 1-minute klines, Jan 2025 – Nov 2026). Pooled, SOL moves ~2.0× BTC
 * on CPI, ~2.2× on the Fed and ~1.7× on jobs; ETH ~1.8×. Most of that excess
 * is 2025: in 2026 SOL moves ~1.3–1.7× BTC on Binance and Phoenix alike
 * (docs/MODEL.md, "SOL relative to BTC").
 *
 * Used for assets without an explicit JUMP_BETA. BTC and SOL keep 1 and 1.5,
 * the current-regime value the model owner chose; MEASURED_SOL_BETA is the
 * pooled figure, kept as the one-line switch if later prints call for it.
 */
export const MEASURED_EVENT_BETA: Partial<Record<EventKind, Record<string, number>>> = (() => {
  const t = eventBetaTable();
  return { cpi: t.cpi, jobs: t.jobs, fomc: t.fomc, "fomc-presser": t.fomc, pce: t.pce };
})();
export const MEASURED_SOL_BETA = measuredBeta("SOL") ?? 1.5;

/** Cap on how far a jump can scale above its class reference (meme coins). */
export const MAX_JUMP_SCALE = 2.5;

/** The odds window: 90 minutes, release 30 minutes in (brief). */
export const WINDOW_MINUTES = 90;
export const RELEASE_OFFSET_MINUTES = 30;

/**
 * Shock scenario for the release jump: 85% an ordinary print, 15% a shock
 * print 2.5x the size. Fat tails at equal variance would *lower* high-leverage
 * odds (validation report, section 6), and traders fear the bigger print, so
 * the shock scenario adds a tail and raises the SD.
 */
export const SHOCK_MIXTURE: { weight: number; scale: number }[] = [
  { weight: 0.85, scale: 1 },
  { weight: 0.15, scale: 2.5 },
];

/** Asset class of every Phoenix market at config time (FX pairs come back unlabelled). */
export const ASSET_CLASS: Record<string, AssetClass> = {
  // equities
  "AAPL": "equities", "AMAT": "equities", "AMD": "equities", "AMZN": "equities", "ANT": "equities", "ARM": "equities", "ASML": "equities", "AVGO": "equities",
  "BABA": "equities", "CBRS": "equities", "COIN": "equities", "CRCL": "equities", "CRDO": "equities", "CRM": "equities", "CRWD": "equities", "CRWV": "equities",
  "CSCO": "equities", "DELL": "equities", "GOOGL": "equities", "HOOD": "equities", "IBM": "equities", "INTC": "equities", "IREN": "equities", "KLAC": "equities",
  "LLY": "equities", "META": "equities", "MRNA": "equities", "MRVL": "equities", "MSFT": "equities", "MSTR": "equities", "MU": "equities", "NBIS": "equities",
  "NET": "equities", "NFLX": "equities", "NVDA": "equities", "OPEN": "equities", "ORCL": "equities", "PANW": "equities", "PLTR": "equities", "QCOM": "equities",
  "QQQ": "equities", "SHAZ": "equities", "SKHY": "equities", "SNDK": "equities", "SNOW": "equities", "SOXL": "equities", "SPCX": "equities", "SPY": "equities",
  "TLT": "equities", "TSLA": "equities", "TSM": "equities", "TXN": "equities",
  // crypto
  "AAVE": "crypto", "ADA": "crypto", "AERO": "crypto", "ANSEM": "crypto", "ARB": "crypto", "AVAX": "crypto", "BNB": "crypto", "BP": "crypto",
  "BTC": "crypto", "CHIP": "crypto", "CRV": "crypto", "DOGE": "crypto", "DRV": "crypto", "ENA": "crypto", "ETH": "crypto", "FARTCOIN": "crypto",
  "FET": "crypto", "FIL": "crypto", "HYPE": "crypto", "JTO": "crypto", "JUP": "crypto", "LINK": "crypto", "LIT": "crypto", "LTC": "crypto",
  "MEGA": "crypto", "MET": "crypto", "METADAO": "crypto", "MON": "crypto", "MORPHO": "crypto", "NEAR": "crypto", "ONDO": "crypto", "ORCA": "crypto",
  "ORE": "crypto", "PEARL": "crypto", "PONS": "crypto", "PUMP": "crypto", "RAY": "crypto", "RENDER": "crypto", "SKR": "crypto", "SOL": "crypto",
  "STONK": "crypto", "SUI": "crypto", "TAO": "crypto", "TRX": "crypto", "UNI": "crypto", "VIRTUAL": "crypto", "VVV": "crypto", "WLD": "crypto",
  "XLM": "crypto", "XPL": "crypto", "XRP": "crypto", "ZEC": "crypto", "ZRO": "crypto", "kBONK": "crypto", "kPEPE": "crypto", "kSHIB": "crypto",
  // commodities
  "COPPER": "commodities", "GOLD": "commodities", "SILVER": "commodities", "WTIOIL": "commodities",
  // fx
  "EURUSD": "fx", "GBPUSD": "fx", "USDJPY": "fx",
};

/** Normalise a Phoenix asset class (FX pairs come back with none). */
export function classifySymbol(symbol: string, assetClass?: string | null): AssetClass {
  if (assetClass === "crypto" || assetClass === "equities" || assetClass === "commodities") return assetClass;
  if (!assetClass && ASSET_CLASS[symbol]) return ASSET_CLASS[symbol];
  if (assetClass === "fx" || (/^[A-Z]{6}$/.test(symbol) && /USD|EUR|JPY|GBP|CHF|AUD|CAD/.test(symbol))) return "fx";
  return "other";
}

export function volFor(symbol: string, assetClass: AssetClass): number {
  return ASSET_VOL[symbol] ?? CLASS_VOL[assetClass];
}

/** The brief-era jump SD (v1 model): class default × the asset's beta. The floor below scales from it. */
export function priorJumpSd(symbol: string, assetClass: AssetClass, kind: EventKind, eventSymbol?: string): number {
  if (kind === "earnings") return eventSymbol === symbol ? EVENT_JUMP.earnings.equities : 0;
  const base = EVENT_JUMP[kind][assetClass];
  return base * jumpScale(symbol, assetClass, kind);
}

function jumpScale(symbol: string, assetClass: AssetClass, kind: EventKind): number {
  return (
    JUMP_BETA[symbol] ??
    (assetClass === "crypto" ? MEASURED_EVENT_BETA[kind]?.[symbol] : undefined) ??
    Math.min(MAX_JUMP_SCALE, volFor(symbol, assetClass) / CLASS_REF_VOL[assetClass])
  );
}

/**
 * Release jumps fitted from Phoenix's own 1-minute marks around 2026's jobs,
 * CPI and Fed releases (scripts/calibrate-jumps.mjs, 29 releases): the SD of
 * the release move net of the quiet window's diffusion,
 * sqrt(E[r²_event] − E[r²_quiet]). Only fits with at least MIN_FIT_RELEASES
 * releases are used.
 */
export const MIN_FIT_RELEASES = 7;
type FitKind = "jobs" | "cpi" | "fomc";
const FIT_KINDS: Partial<Record<EventKind, FitKind>> = { jobs: "jobs", cpi: "cpi", fomc: "fomc", "fomc-presser": "fomc" };
/** From docs/calibration/jumps-2026-12-03.json (kept inline so the browser bundle skips the file; a test pins the two together). */
export const FITTED_JUMP: Record<string, Partial<Record<FitKind, number>>> = {
  BTC: { jobs: 0.0076, cpi: 0.00836, fomc: 0.00429 },
  ETH: { jobs: 0.01184, cpi: 0.01675, fomc: 0.00644 },
  SOL: { jobs: 0.00644, cpi: 0.01389, fomc: 0.00492 },
  GOLD: { jobs: 0.00852, cpi: 0.00815 },
};

/**
 * Floor on a fitted jump, as a fraction of the brief-era size. Eleven releases
 * per kind cannot pin the tail (most prints are small; the few large ones are
 * what liquidate), so no fit may fall below half the prior.
 */
export const JUMP_FLOOR = 0.5;

/**
 * Fitted jumps measure the release's close-to-close move; a liquidation is a
 * touch, and prints overshoot their close inside the window. Scoring fitted
 * jumps against touches (pnpm backtest --windows) put the factor at 1.45 on
 * 2024–25 Binance releases, 1.25 on 2026's and about 1.2 on Phoenix's 2026
 * marks; 1.3 sits between them and brings both sources within ~10% of
 * calibrated (Binance 102 touched / 92.2 expected, Phoenix 45 / 49.1).
 */
export const TOUCH_JUMP_FACTOR = 1.3;

export type JumpSource = "fitted" | "floor" | "scaled" | "prior";

/**
 * Jump SD for an asset through an event kind, with its provenance:
 *  - fitted: the asset's own fit for this kind (above the floor)
 *  - scaled: BTC's fit scaled by the asset's beta (crypto without its own fit)
 *  - floor: a fit that fell under JUMP_FLOOR × prior, raised to it
 *  - prior: no fit for this kind (PCE, GDP, earnings, other classes)
 */
export function jumpFor(symbol: string, assetClass: AssetClass, kind: EventKind, eventSymbol?: string): { sd: number; source: JumpSource } {
  const prior = priorJumpSd(symbol, assetClass, kind, eventSymbol);
  const fk = FIT_KINDS[kind];
  if (kind === "earnings" || !fk || prior <= 0) return { sd: prior, source: "prior" };
  // The press conference shares the Fed's window; it scales by the prior ratio.
  const presser = kind === "fomc-presser" ? EVENT_JUMP["fomc-presser"][assetClass] / EVENT_JUMP.fomc[assetClass] : 1;
  let fit: number | undefined = FITTED_JUMP[symbol]?.[fk];
  let source: JumpSource = "fitted";
  if (fit === undefined && assetClass === "crypto" && FITTED_JUMP.BTC?.[fk] !== undefined) {
    fit = FITTED_JUMP.BTC[fk]! * jumpScale(symbol, assetClass, kind);
    source = "scaled";
  }
  if (fit === undefined) return { sd: prior, source: "prior" };
  fit *= presser * TOUCH_JUMP_FACTOR;
  const floor = JUMP_FLOOR * prior;
  return fit >= floor ? { sd: fit, source } : { sd: floor, source: "floor" };
}

/** Jump SD for an asset through an event kind (v2: fitted with a floor; see jumpFor). */
export function jumpSdFor(symbol: string, assetClass: AssetClass, kind: EventKind, eventSymbol?: string): number {
  return jumpFor(symbol, assetClass, kind, eventSymbol).sd;
}

/** The release jump as a mixture; `shock` switches on the fat-tail scenario. */
export function jumpMixture(sd: number, shock = false): JumpComponent[] {
  if (sd <= 0) return [];
  if (!shock) return [{ weight: 1, mean: 0, sd }];
  return SHOCK_MIXTURE.map((c) => ({ weight: c.weight, mean: 0, sd: sd * c.scale }));
}
