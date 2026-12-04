/**
 * What the order ticket would do, shared with the chart so the resulting
 * liquidation and limit prices draw live while the trader types.
 */
import { slice } from "./store";

export interface TicketPreview {
  symbol: string;
  side: "long" | "short";
  /** Limit price, null for market orders. */
  price: number | null;
  liq: number | null;
  takeProfit: number | null;
  stopLoss: number | null;
}

export const ticketPreview = slice<TicketPreview | null>(null);
