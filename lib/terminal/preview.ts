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

/**
 * The ticket's side and leverage, shared with the event deck above the chart
 * so its liq odds through each event follow the slider. Null until the ticket
 * mounts; the deck then assumes a 10x long (or the market's max, if lower).
 */
export const ticketIntent = slice<{ symbol: string; side: "long" | "short"; leverage: number } | null>(null);
