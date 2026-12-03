/**
 * DFlow's tokenized Kalshi markets: kept as a provider so the registry and UI
 * can say why it is absent, but it serves nothing. Evidence (2026-12-03): the
 * prediction-market docs were removed, dev-prediction-markets-api.dflow.net
 * has no DNS record, and DefiLlama shows $56 TVL and $0 volume since July.
 * If it comes back, implement reads here against its API and flip `state`.
 */
import type { Contract, Orderbook, PriceLadder, Ticket, VenueStatus } from "./types";
import type { EventContracts, ExecutionPlan, VenueProvider } from "./venue";

export class DflowProvider implements VenueProvider {
  readonly id = "dflow" as const;

  status(): VenueStatus {
    return {
      venue: "dflow",
      state: "dormant",
      execution: "none",
      note: "DFlow's tokenized Kalshi markets are dormant (no API host, no volume since July 2026).",
    };
  }

  async eventContracts(): Promise<EventContracts | null> {
    return null;
  }
  async priceLadder(): Promise<PriceLadder | null> {
    return null;
  }
  async touchContracts(): Promise<Contract[]> {
    return [];
  }
  async orderbook(ticker: string): Promise<Orderbook> {
    return { venue: "dflow", marketTicker: ticker, yesAsks: [], noAsks: [], asOf: Date.now() };
  }
  takerFee(): number {
    return 0;
  }
  async prepareExecution(_ticket: Ticket): Promise<ExecutionPlan> {
    void _ticket;
    throw new Error("DFlow is dormant.");
  }
}
