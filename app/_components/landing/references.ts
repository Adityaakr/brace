import { BRANDS, type Brand } from "../../_lib/brands";

/*
 * Who has asked for this. Public statements of the problem, quoted exactly
 * from the linked source (docs/PROOF-REFERENCES.md keeps the full record).
 * None of them is about Brace, and none endorses it.
 */
export interface Reference {
  who: string;
  role: string;
  /**
   * A person's own public photo (self-hosted copy in public/people) or an
   * organisation's official mark from brands.ts. Sources in docs/PROOF-REFERENCES.md.
   */
  mark: { photo: string } | Brand;
  /** Exactly as the source has it; a leading or trailing "…" marks a cut. */
  quote: string;
  /** The source's own sentence around the quote, copied verbatim, so a test can hold the quote to it. */
  excerpt: string;
  context: string;
  source: string;
  date: string;
  href: string;
}

export const REFERENCES: Reference[] = [
  {
    who: "Kyle Samani",
    role: "Chairman, Forward Industries",
    mark: { photo: "/people/kyle-samani.webp" },
    quote: "Fans managing many positions have a specific workflow that a general trading screen does not fully serve.",
    excerpt: "Prediction market primitives let teams concentrate on the experience around live events. Fans managing many positions have a specific workflow that a general trading screen does not fully serve.",
    context: "The Foundation's write-up of his request, “Game-day mode for prediction markets”: one live view of every open position, beside the action.",
    source: "Solana Foundation, Request for Startups",
    date: "November 9, 2026",
    href: "https://solana.com/request-for-startups#prediction-markets",
  },
  {
    who: "Toly",
    role: "Co-founder, Solana Labs",
    mark: { photo: "/people/toly.webp" },
    quote: "…grow Solana’s share of perpetual trading and keep expanding across other markets.",
    excerpt: "Toly’s request is deliberately broad: grow Solana’s share of perpetual trading and keep expanding across other markets.",
    context: "The Foundation's write-up of his request, “Perps and onchain trading”: venues, trading products and infrastructure that earn real usage.",
    source: "Solana Foundation, Request for Startups",
    date: "November 9, 2026",
    href: "https://solana.com/request-for-startups#perps-and-onchain-trading",
  },
  {
    who: "Solana Foundation",
    role: "Perps and Prediction Markets hackathon",
    mark: BRANDS.solana,
    quote: "…margin and risk engines, liquidations and keepers…",
    excerpt: "Perpetuals: perp DEXs and order books, margin and risk engines, liquidations and keepers",
    context: "What it asks builders to make for perpetuals, beside “risk dashboards” for infrastructure. Judged by Phoenix, World and Solflare.",
    source: "Hackathon brief",
    date: "December 1, 2026",
    href: "https://hackathons.solana.com/hackathons/perps-and-prediction-markets",
  },
  {
    who: "CoinGlass",
    role: "Liquidation data",
    mark: BRANDS.coinglass,
    quote: "…the largest liquidation event in crypto history…",
    excerpt: "It led to what data tracker Coinglass called “the largest liquidation event in crypto history,” the report added",
    context: "October 10, 2025: a tariff announcement, then more than $19 billion of leveraged positions wiped out and over 1.6 million traders liquidated.",
    source: "PYMNTS, citing Bloomberg News",
    date: "October 12, 2025",
    href: "https://www.pymnts.com/cryptocurrency/2025/tariffs-trigger-record-19-billion-in-crypto-liquidations/",
  },
  {
    who: "CoinGlass",
    role: "2025 liquidations report",
    mark: BRANDS.coinglass,
    quote: "Systemic stress was targeted and concentrated in a few brief but acute crises.",
    excerpt: "Systemic stress was targeted and concentrated in a few brief but acute crises.",
    context: "Forced liquidations neared $150 billion in 2025, about $500 million a day, with the worst of it packed into a few days.",
    source: "ForkLog, on the CoinGlass report",
    date: "December 25, 2025",
    href: "https://forklog.com/en/forced-liquidations-in-2025-surpass-150-billion/",
  },
  {
    who: "Phoenix",
    role: "Take profit and stop loss docs",
    mark: BRANDS.phoenix,
    quote: "Triggers are evaluated against the market's mark price.",
    excerpt: "Triggers are evaluated against the market's mark price.",
    context: "A stop watches the price, not the calendar. It acts once an event has moved the market, never before it.",
    source: "Phoenix documentation",
    date: "Checked December 5, 2026",
    href: "https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss",
  },
];
