/**
 * A sample position for the Hedge and Neutralize section, for a visitor with
 * no wallet connected: a real Phoenix market (its live mark, book, leverage
 * tiers and taker fee) with a made-up size. It is priced by the same
 * toTicketSeed and plays as a real position, and carries `demo: true`, so the
 * tickets price live and nothing can be signed for it. Every page that shows
 * one labels it "Sample".
 */
import { maintenanceRateFor } from "@/lib/odds/distance";
import type { Account, EventDef, Market, Position, Side } from "@/lib/types";
import { toTicketSeed, type TicketSeed } from "./seed";
import type { Orderbook } from "./types";

/** The authority a sample ticket carries: not an address, so no wallet ever owns it. */
export const SAMPLE_AUTHORITY = "sample";

export interface SampleSpec {
  symbol: string;
  side: Side;
  leverage: number;
  /** Margin in the position, USD. The sample also holds this much idle in its cross account, for Shield. */
  margin: number;
}

/** 20x: high enough that a release's 3σ move reaches the liquidation price, which is what the section is for. */
export const SAMPLE_DEFAULT: SampleSpec = { symbol: "SOL", side: "long", leverage: 20, margin: 1_000 };
export const SAMPLE_LEVERAGES = [3, 5, 10, 20, 50] as const;
export const SAMPLE_MARGINS = [250, 1_000, 5_000] as const;

const SYMBOL = /^[A-Z0-9]{1,16}$/;

/** Read a sample from query values, falling back field by field to the default; leverage capped at the market's max. */
export function parseSample(q: { sym?: string; side?: string; lev?: string; margin?: string }, maxLeverage?: number | null): SampleSpec {
  const symbol = (q.sym ?? "").toUpperCase();
  const side = q.side === "short" ? "short" : q.side === "long" ? "long" : SAMPLE_DEFAULT.side;
  const lev = Number(q.lev);
  const margin = Number(q.margin);
  const cap = maxLeverage && maxLeverage >= 1 ? maxLeverage : 100;
  return {
    symbol: SYMBOL.test(symbol) ? symbol : SAMPLE_DEFAULT.symbol,
    side,
    leverage: Number.isFinite(lev) && lev >= 1 ? Math.min(Math.round(lev * 2) / 2, cap) : Math.min(SAMPLE_DEFAULT.leverage, cap),
    margin: Number.isFinite(margin) && margin >= 10 && margin <= 1_000_000 ? Math.round(margin) : SAMPLE_DEFAULT.margin,
  };
}

/** The sample as a Phoenix position: isolated in subaccount 1, opened at the mark. */
export function samplePosition(spec: SampleSpec, mark: number, market: Pick<Market, "tiers" | "maintenanceFactor">): Position {
  const notional = spec.margin * spec.leverage;
  const size = notional / mark;
  return {
    id: `${SAMPLE_AUTHORITY}:0:1:${spec.symbol}`,
    symbol: spec.symbol,
    side: spec.side,
    size,
    entryPrice: mark,
    markPrice: mark,
    notional,
    marginMode: "isolated",
    subaccountIndex: 1,
    collateral: spec.margin,
    unrealizedPnl: 0,
    maintenanceRate: maintenanceRateFor(market, size),
    otherMaintenanceMargin: 0,
    phoenixLiquidationPrice: null,
    leverage: spec.leverage,
  };
}

export function sampleSeed(args: {
  spec: SampleSpec;
  mark: number;
  market: Pick<Market, "tiers" | "maintenanceFactor" | "takerFee">;
  event: EventDef;
  book: Orderbook | null;
  builderFeeBps: number;
  flightRouted: boolean;
  defaultSlippageBps: number;
  maxSlippageBps: number;
  solUsd: number;
}): TicketSeed {
  const position = samplePosition(args.spec, args.mark, args.market);
  const account: Account = {
    authority: SAMPLE_AUTHORITY,
    slot: 0,
    fetchedAt: 0,
    positions: [position],
    // As much idle in cross as in the position, so the sample can show Shield.
    cross: { equity: args.spec.margin, maintenanceMargin: 0, initialMargin: 0, riskTier: "sample" },
    totalEquity: args.spec.margin * 2,
    empty: false,
  };
  return toTicketSeed({
    account,
    position,
    event: args.event,
    takerFee: args.market.takerFee,
    book: args.book,
    builderFeeBps: args.builderFeeBps,
    flightRouted: args.flightRouted,
    defaultSlippageBps: args.defaultSlippageBps,
    maxSlippageBps: args.maxSlippageBps,
    solUsd: args.solUsd,
    demo: true,
  });
}

export function isSampleSeed(seed: Pick<TicketSeed, "authority">): boolean {
  return seed.authority === SAMPLE_AUTHORITY;
}
