/**
 * Demo and sample data. The demo book is a real `Account` that runs through
 * the real odds engine, so its numbers are model output, not hand-typed. The
 * SOL 20x long is the spec's acceptance case: 3.06% away, ~9.4% vs ~0.06%.
 *
 * Receipt, board and calibration samples are illustrative layouts, labelled
 * "sample" wherever they render, until lib/receipts publishes real ones.
 */
import type { Account, Position as LibPosition } from "@/lib/types";
import type { BoardStats, Calibration, Receipt, SlateEvent } from "./model";
import { band } from "./format";

export const DEMO_ADDRESS = "demo";

function pos(p: Omit<LibPosition, "id" | "subaccountIndex" | "otherMaintenanceMargin" | "phoenixLiquidationPrice" | "leverage" | "notional"> & { subaccountIndex: number }): LibPosition {
  const notional = p.size * p.markPrice;
  return {
    ...p,
    id: `demo:0:${p.subaccountIndex}:${p.symbol}`,
    notional,
    otherMaintenanceMargin: 0,
    phoenixLiquidationPrice: null,
    leverage: notional / p.collateral,
  };
}

/** Demo book: three isolated positions sized to round notionals at the marks shown. */
export const DEMO_ACCOUNT: Account = {
  authority: DEMO_ADDRESS,
  slot: 0,
  fetchedAt: Date.UTC(2026, 11, 3, 14, 0),
  empty: false,
  cross: null,
  totalEquity: 2100,
  positions: [
    pos({ symbol: "SOL", side: "long", size: 10000 / 65.43, entryPrice: 64.9, markPrice: 65.43, marginMode: "isolated", subaccountIndex: 1, collateral: 500, unrealizedPnl: 81, maintenanceRate: 0.02 }),
    pos({ symbol: "ETH", side: "long", size: 6000 / 2950, entryPrice: 2968.4, markPrice: 2950, marginMode: "isolated", subaccountIndex: 2, collateral: 400, unrealizedPnl: -37.42, maintenanceRate: 0.02 }),
    pos({ symbol: "BTC", side: "short", size: 12000 / 86420, entryPrice: 86910, markPrice: 86420, marginMode: "isolated", subaccountIndex: 3, collateral: 1200, unrealizedPnl: 68.04, maintenanceRate: 0.01 }),
  ],
};


/** Sample receipt: illustrative only, labelled "sample" wherever it renders. */
export function sampleReceipt(event: SlateEvent): Receipt {
  const lines: Receipt["lines"] = [
      { wallet: "7xKX…9fQm", market: "SOL", side: "long", leverage: 20, quoted: 0.094, quiet: 0.0006, liqDistance: 0.0306, realizedMove: -0.021, touched: false },
      { wallet: "3pNa…Lw2e", market: "SOL", side: "long", leverage: 25, quoted: 0.27, quiet: 0.004, liqDistance: 0.0204, realizedMove: -0.021, touched: true },
      { wallet: "9dRt…uP4c", market: "ETH", side: "long", leverage: 15, quoted: 0.0092, quiet: 0.00004, liqDistance: 0.0476, realizedMove: -0.017, touched: false },
      { wallet: "Fq2m…8hVz", market: "SOL", side: "short", leverage: 20, quoted: 0.081, quiet: 0.0006, liqDistance: 0.0303, realizedMove: 0.012, touched: false },
      { wallet: "BvU1…kE7s", market: "BTC", side: "long", leverage: 30, quoted: 0.12, quiet: 0.0011, liqDistance: 0.0237, realizedMove: -0.014, touched: false },
  ];
  const brier = lines.reduce((a, l) => a + (l.quoted - (l.touched ? 1 : 0)) ** 2, 0) / lines.length;
  return {
    event,
    state: "upcoming",
    realized: [],
    lines,
    summary: {
      positions: lines.length,
      expectedTouches: lines.reduce((a, l) => a + l.quoted, 0),
      touched: lines.filter((l) => l.touched).length,
      brier,
    },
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
  return {
    wallets: 38,
    positions: rows.length * 7,
    notional: rows.reduce((s, [, n]) => s + n, 0),
    notionalAbove25: rows.filter(([p]) => p >= 0.25).reduce((s, [, n]) => s + n, 0),
    bands,
  };
}

export function emptyCalibration(events: SlateEvent[]): Calibration {
  return {
    events: events.map((e) => ({ slug: e.slug, title: e.title, at: e.at, positions: 0, brier: null, state: "upcoming" as const })),
    buckets: [],
    totalPositions: 0,
  };
}
