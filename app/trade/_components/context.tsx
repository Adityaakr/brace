"use client";

import { createContext, useContext } from "react";
import type { AccountHandle, MarketSpec } from "@/lib/terminal/account";
import type { MarketStore } from "@/lib/terminal/market";
import type { BuildRequest } from "@/lib/trade/types";
import type { Position } from "@/lib/types";
import type { TerminalData, TerminalEvent } from "../_lib/data";

export interface TxIntent {
  req: BuildRequest;
  /** Dialog title, e.g. "Buy 2.5 SOL". */
  title: string;
  /** Button label on the review step. */
  signLabel?: string;
}

export interface Ctx {
  data: TerminalData;
  symbol: string;
  spec: MarketSpec;
  specs: Map<string, MarketSpec>;
  events: TerminalEvent[];
  market: MarketStore;
  account: AccountHandle;
  /** Signed-in wallet (Privy embedded/linked or a Wallet Standard wallet), or null. */
  authority: string | null;
  /** Whose account is shown: the signed-in wallet, else this device's saved book (read-only). */
  viewer: string | null;
  /** Price decimals for this market. */
  dp: number;
  /** Open the simulate → review → sign dialog. */
  transact(intent: TxIntent): void;
  /** Open the Neutralize drawer for a position ("Fix my odds" passes Timeout and its target leverage). */
  neutralize(p: Position, eventId?: string, fix?: { leverage: number }): void;
  /** Deposit / withdraw dialog. */
  funds(kind: "deposit" | "withdraw"): void;
  /** Prefill the ticket from a click on the book / chart. */
  setTicketPrice(p: number): void;
  ticketPrice: number | null;
}

export const TerminalCtx = createContext<Ctx | null>(null);

export function useTerminal(): Ctx {
  const c = useContext(TerminalCtx);
  if (!c) throw new Error("useTerminal outside <Terminal>");
  return c;
}
