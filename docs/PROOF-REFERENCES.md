# Proof: who's asking for this

The landing's Proof section (`/#proof`) ends with "Who's asking for this": six public statements about the problem Brace works on. Each one is quoted exactly from the linked source. None of them is about Brace, and none endorses it.

The data lives in `app/_components/landing/references.ts`. Each entry keeps the source's own sentence around the quote (`excerpt`), and `references.test.ts` checks that the quote sits inside it word for word. To change a quote, re-read the source and update the excerpt as well.

Checked December 5, 2026.

| # | Who | Quote (as on the page) | Source | Date | Link |
|---|---|---|---|---|---|
| 1 | Kyle Samani, Chairman, Forward Industries | "Fans managing many positions have a specific workflow that a general trading screen does not fully serve." | Solana Foundation, Request for Startups, "Game-day mode for prediction markets" (Kyle Samani is the named speaker) | November 9, 2026 | https://solana.com/request-for-startups#prediction-markets |
| 2 | Toly, co-founder of Solana | "…grow Solana's share of perpetual trading and keep expanding across other markets." | Solana Foundation, Request for Startups, "Perps and onchain trading" | November 9, 2026 | https://solana.com/request-for-startups#perps-and-onchain-trading |
| 3 | Solana Foundation | "…margin and risk engines, liquidations and keepers…" | Perps and Prediction Markets hackathon brief, "What to build" under Perpetuals ("risk dashboards" is under Infrastructure) | December 1, 2026 | https://hackathons.solana.com/hackathons/perps-and-prediction-markets |
| 4 | CoinGlass | "…the largest liquidation event in crypto history…" | PYMNTS, citing Bloomberg News: more than $19 billion wiped out and more than 1.6 million traders liquidated after the October 10, 2025 tariff announcement | October 12, 2025 | https://www.pymnts.com/cryptocurrency/2025/tariffs-trigger-record-19-billion-in-crypto-liquidations/ |
| 5 | CoinGlass | "Systemic stress was targeted and concentrated in a few brief but acute crises." | ForkLog, on CoinGlass's 2025 report: liquidations near $150 billion, about $500 million a day | December 25, 2025 | https://forklog.com/en/forced-liquidations-in-2025-surpass-150-billion/ |
| 6 | Phoenix | "Triggers are evaluated against the market's mark price." | Phoenix documentation, Take Profit and Stop Loss | checked December 5, 2026 | https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss |

## How each source was read

1. **Request for Startups.** The source is the Foundation's Markdown guide behind the page, [request-for-startups.md](https://github.com/solana-foundation/solana-com/blob/main/apps/web/public/request-for-startups.md), added on 2026-11-09 (commit "feat(web): add request for startups page (#2115)"). The page credits each request to a named speaker, with a video. Entries 1 and 2 are the Foundation's write-up of each request, not a transcript, and the landing says so ("The Foundation's write-up of his request").
   - Kyle Samani's video: https://www.youtube.com/watch?v=ZVyQVSQ9s6U
   - Toly's video: https://www.youtube.com/watch?v=r9ZQuh3ShV8
2. **Hackathon brief.** Read from the event page's embedded content. Perpetuals: "perp DEXs and order books, margin and risk engines, liquidations and keepers". Infrastructure: "price feeds, data and analytics, risk dashboards, settlement".
3. **PYMNTS.** The article text, read in full. Its sentence: "It led to what data tracker Coinglass called “the largest liquidation event in crypto history,” the report added". It also reports "more than $19 billion had been wiped out and more than 1.6 million traders liquidated".
4. **ForkLog.** The article text, read in full. It cites the CoinGlass report for the near-$150 billion total and the $500 million daily average.
5. **Phoenix docs.** Read from the page's Markdown, `take-profit-stop-loss.md`.

## Left out

- **Kyle Samani on liquidations.** I found no public statement by him about liquidations, event risk or leveraged perps. The only on-topic source is his Request for Startups entry (row 1), which is about a live view of a fan's open prediction-market positions. The landing cites that request as it is, and does not tie him to liquidations or to Brace.
- **Secondary-only figures.** Figures that were only read as search excerpts stay in the page's numbered notes, not in this block.
