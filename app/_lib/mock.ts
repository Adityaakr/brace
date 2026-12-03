/**
 * Demo data. Used for the demo wallet and as the fallback while the data layer
 * is unavailable. Every screen that shows it says "demo" or "sample", so none
 * of these numbers can be mistaken for a live quote or a real receipt.
 *
 * Odds values follow the brief's model (lognormal 70% vol for SOL, one Gaussian
 * jump at the release, 90-minute window with the print 30 minutes in); the SOL
 * 20x jobs case is the spec's acceptance test: 3.06% away, ~9.4% vs ~0.06%.
 */
import type {
  BoardStats,
  Calibration,
  EventExposure,
  PositionOdds,
  Receipt,
  SlateEvent,
  Wallet,
} from "./model";
import { band } from "./format";

export const DEMO_ADDRESS = "demo";

const MODEL = "Lognormal diffusion + one Gaussian jump at the release; probability of touching the liquidation level";

/** Window: 30 minutes before the release to 60 after. */
function win(at: string) {
  const t = new Date(at).getTime();
  return { windowStart: new Date(t - 30 * 60_000).toISOString(), windowEnd: new Date(t + 60 * 60_000).toISOString() };
}

export const EVENTS: SlateEvent[] = [
  {
    slug: "jobs-2026-12-04",
    kind: "jobs",
    title: "US jobs report",
    short: "Jobs",
    detail: "November nonfarm payrolls and unemployment, BLS",
    at: "2026-12-04T13:30:00Z",
    ...win("2026-12-04T13:30:00Z"),
    jumpSd: { SOL: 0.018, ETH: 0.015, BTC: 0.012 },
    outcomes: [
      { label: "Hot: payrolls well above forecast", prob: 0.25, move: -0.012, source: "model" },
      { label: "In line", prob: 0.5, move: 0.001, source: "model" },
      { label: "Cold: payrolls well below forecast", prob: 0.25, move: 0.011, source: "model" },
    ],
    sourceUrl: "https://www.bls.gov/schedule/news_release/empsit.htm",
  },
  {
    slug: "fed-2026-12-09",
    kind: "fed",
    title: "Fed decision",
    short: "Fed",
    detail: "FOMC rate decision, then the 2:30pm press conference",
    at: "2026-12-09T19:00:00Z",
    ...win("2026-12-09T19:00:00Z"),
    also: { label: "Press conference", at: "2026-12-09T19:30:00Z" },
    jumpSd: { SOL: 0.015, ETH: 0.0125, BTC: 0.01 },
    outcomes: [
      { label: "Hike above 25 bp", prob: 0.045, move: -0.03, source: "kalshi" },
      { label: "Hike 25 bp (priced)", prob: 0.94, move: -0.002, source: "kalshi" },
      { label: "Hold", prob: 0.015, move: 0.025, source: "kalshi" },
    ],
    sourceUrl: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
  },
  {
    slug: "cpi-2026-12-10",
    kind: "cpi",
    title: "US CPI",
    short: "CPI",
    detail: "November consumer prices, BLS",
    at: "2026-12-10T13:30:00Z",
    ...win("2026-12-10T13:30:00Z"),
    jumpSd: { SOL: 0.018, ETH: 0.015, BTC: 0.012 },
    outcomes: [
      { label: "Hot: 0.4% or more m/m", prob: 0.25, move: -0.018, source: "model" },
      { label: "In line: 0.3%", prob: 0.5, move: 0.002, source: "model" },
      { label: "Cool: 0.2% or less", prob: 0.25, move: 0.016, source: "model" },
    ],
    sourceUrl: "https://www.bls.gov/schedule/news_release/cpi.htm",
  },
];

/** Outcome moves above are BTC-equivalent; other assets scale by their jump SD. */
export function moveFor(event: SlateEvent, market: string, btcMove: number): number {
  const btc = event.jumpSd.BTC ?? 0.012;
  const k = (event.jumpSd[market] ?? btc) / btc;
  return btcMove * k;
}

export const DEMO_WALLET: Wallet = {
  address: DEMO_ADDRESS,
  label: "Demo wallet",
  equity: 2100,
  collateral: 2100,
  marginMode: "isolated",
  fetchedAt: "2026-12-03T14:00:00Z",
  source: "demo",
  positions: [
    {
      market: "SOL",
      side: "long",
      size: 152.83,
      entryPrice: 64.9,
      markPrice: 65.43,
      notional: 10000,
      collateral: 500,
      leverage: 20,
      liqPrice: 63.428,
      liqDistance: 0.03061,
      marginMode: "isolated",
      maintenanceRate: 0.02,
      unrealizedPnl: 81.0,
    },
    {
      market: "ETH",
      side: "long",
      size: 2.0339,
      entryPrice: 2968.4,
      markPrice: 2950.0,
      notional: 6000,
      collateral: 400,
      leverage: 15,
      liqPrice: 2809.6,
      liqDistance: 0.04762,
      marginMode: "isolated",
      maintenanceRate: 0.02,
      unrealizedPnl: -37.42,
    },
    {
      market: "BTC",
      side: "short",
      size: 0.13886,
      entryPrice: 86910,
      markPrice: 86420,
      notional: 12000,
      collateral: 1200,
      leverage: 10,
      liqPrice: 94120,
      liqDistance: 0.08911,
      marginMode: "isolated",
      maintenanceRate: 0.01,
      unrealizedPnl: 68.04,
    },
  ],
};

const VOL: Record<string, number> = { SOL: 0.7, ETH: 0.6, BTC: 0.45 };

/** [withEvent, quiet] per event slug per market for the demo book. */
const DEMO_ODDS: Record<string, Record<string, [number, number]>> = {
  "jobs-2026-12-04": { SOL: [0.094, 0.0006], ETH: [0.0092, 0.00004], BTC: [0.00002, 0.0000001] },
  "fed-2026-12-09": { SOL: [0.068, 0.0006], ETH: [0.0051, 0.00004], BTC: [0.00001, 0.0000001] },
  "cpi-2026-12-10": { SOL: [0.096, 0.0007], ETH: [0.0098, 0.00004], BTC: [0.00002, 0.0000001] },
};

export function demoOdds(wallet: Wallet, event: SlateEvent): PositionOdds[] {
  return wallet.positions.map((p) => {
    const [withEvent, quiet] = DEMO_ODDS[event.slug]?.[p.market] ?? [0, 0];
    return {
      market: p.market,
      side: p.side,
      withEvent,
      quiet,
      inputs: {
        vol: VOL[p.market] ?? 0.7,
        jumpSd: event.jumpSd[p.market] ?? 0.012,
        windowMinutes: 90,
        releaseOffsetMinutes: 30,
        liqDistance: p.liqDistance,
        model: MODEL,
        paths: 400_000,
      },
    };
  });
}

export function demoExposures(wallet: Wallet): EventExposure[] {
  return EVENTS.map((event) => {
    const odds = demoOdds(wallet, event).sort((a, b) => b.withEvent - a.withEvent);
    const maxOdds = odds[0]?.withEvent ?? 0;
    return { event, odds, maxOdds, status: wallet.positions.length ? "exposed" : "clear" };
  });
}

/** Sample receipt: illustrative only, labelled "sample" wherever it renders. */
export function sampleReceipt(event: SlateEvent): Receipt {
  return {
    event,
    state: "upcoming",
    snapshotAt: undefined,
    realized: [],
    lines: [
      { wallet: "7xKX…9fQm", market: "SOL", side: "long", leverage: 20, quoted: 0.094, quiet: 0.0006, liqDistance: 0.0306, realizedMove: -0.021, touched: false },
      { wallet: "3pNa…Lw2e", market: "SOL", side: "long", leverage: 25, quoted: 0.27, quiet: 0.004, liqDistance: 0.0204, realizedMove: -0.021, touched: true },
      { wallet: "9dRt…uP4c", market: "ETH", side: "long", leverage: 15, quoted: 0.0092, quiet: 0.00004, liqDistance: 0.0476, realizedMove: -0.017, touched: false },
      { wallet: "Fq2m…8hVz", market: "SOL", side: "short", leverage: 20, quoted: 0.081, quiet: 0.0006, liqDistance: 0.0303, realizedMove: 0.012, touched: false },
      { wallet: "BvU1…kE7s", market: "BTC", side: "long", leverage: 30, quoted: 0.12, quiet: 0.0011, liqDistance: 0.0237, realizedMove: -0.014, touched: false },
    ],
    summary: { positions: 5, meanQuoted: 0.115, touchedShare: 0.2, brier: 0.15 },
  };
}

export function sampleBoard(): BoardStats {
  const rows: [number, number][] = [
    [0.0006, 182_000],
    [0.004, 96_000],
    [0.02, 240_000],
    [0.07, 410_000],
    [0.094, 150_000],
    [0.18, 310_000],
    [0.27, 520_000],
    [0.41, 210_000],
  ];
  const bands = (["calm", "watch", "danger", "critical"] as const).map((b) => {
    const inBand = rows.filter(([p]) => band(p) === b);
    return { band: b, positions: inBand.length * 7, notional: inBand.reduce((s, [, n]) => s + n, 0) };
  });
  const notional = rows.reduce((s, [, n]) => s + n, 0);
  return {
    wallets: 38,
    positions: rows.length * 7,
    notional,
    notionalAbove25: rows.filter(([p]) => p >= 0.25).reduce((s, [, n]) => s + n, 0),
    bands,
  };
}

export function sampleCalibration(): Calibration {
  return {
    events: EVENTS.map((e) => ({ slug: e.slug, title: e.title, at: e.at, positions: 0, brier: null, state: "upcoming" as const })),
    buckets: [
      { lo: 0, hi: 0.01, n: 0, meanQuoted: 0.003, touchedShare: 0 },
      { lo: 0.01, hi: 0.05, n: 0, meanQuoted: 0.025, touchedShare: 0 },
      { lo: 0.05, hi: 0.15, n: 0, meanQuoted: 0.09, touchedShare: 0 },
      { lo: 0.15, hi: 0.35, n: 0, meanQuoted: 0.24, touchedShare: 0 },
      { lo: 0.35, hi: 1, n: 0, meanQuoted: 0.5, touchedShare: 0 },
    ],
    totalPositions: 0,
  };
}
