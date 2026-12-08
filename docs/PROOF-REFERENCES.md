# Proof: who's asking for this

The landing's Proof section (`/#proof`) ends with "Who's asking for this": six public statements about the problem Brace works on. Each one is quoted exactly from the linked source. None of them is about Brace, and none endorses it.

The data lives in `app/_components/landing/references.ts`. Each entry keeps the source's own sentence around the quote (`excerpt`), and `references.test.ts` checks that the quote sits inside it word for word. To change a quote, re-read the source and update the excerpt as well.

Checked December 5, 2026.

| # | Who | Quote (as on the page) | Source | Date | Link |
|---|---|---|---|---|---|
| 1 | Kyle Samani, Chairman, Forward Industries | "Fans managing many positions have a specific workflow that a general trading screen does not fully serve." | Solana Foundation, Request for Startups, "Game-day mode for prediction markets" (Kyle Samani is the named speaker) | November 9, 2026 | https://solana.com/request-for-startups#prediction-markets |
| 2 | Toly, co-founder of Solana Labs (his X bio) | "…grow Solana's share of perpetual trading and keep expanding across other markets." | Solana Foundation, Request for Startups, "Perps and onchain trading" | November 9, 2026 | https://solana.com/request-for-startups#perps-and-onchain-trading |
| 3 | Solana Foundation | "…margin and risk engines, liquidations and keepers…" | Perps and Prediction Markets hackathon brief, "What to build" under Perpetuals ("risk dashboards" is under Infrastructure) | December 1, 2026 | https://hackathons.solana.com/hackathons/perps-and-prediction-markets |
| 4 | CoinGlass | "…the largest liquidation event in crypto history…" | PYMNTS, citing Bloomberg News: more than $19 billion wiped out and more than 1.6 million traders liquidated after the October 10, 2025 tariff announcement | October 12, 2025 | https://www.pymnts.com/cryptocurrency/2025/tariffs-trigger-record-19-billion-in-crypto-liquidations/ |
| 5 | CoinGlass | "Systemic stress was targeted and concentrated in a few brief but acute crises." | ForkLog, on CoinGlass's 2025 report: liquidations near $150 billion, about $500 million a day | December 25, 2025 | https://forklog.com/en/forced-liquidations-in-2025-surpass-150-billion/ |
| 6 | Phoenix | "Triggers are evaluated against the market's mark price." | Phoenix documentation, Take Profit and Stop Loss | checked December 5, 2026 | https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss |

## Images

Every image is a self-hosted copy. Nothing is hotlinked.

| Card | File | Source | Why it is the official one |
|---|---|---|---|
| Kyle Samani | `public/people/kyle-samani.webp` (96 px, cropped square from 802×896) | https://framerusercontent.com/images/gd0AAZA5ZNz62wgVfu5tUfvB0I8.png | It is his board-member photo on Forward Industries' own About page, https://www.forwardindustries.com/about-us, under "Kyle Samani serves as Chairman of the Board of Directors of Forward Industries." |
| Toly | `public/people/toly.webp` (96 px) | https://pbs.twimg.com/profile_images/2120273337930915840/Vew9h7W3_400x400.jpg | It is the current profile picture of his X account, https://x.com/toly ("Co-Founder of Solana Labs"), the account the Request for Startups links. It is an illustrated avatar, and it is what he shows publicly. |
| Solana Foundation | `public/brands/solana.svg` | already in `brands.ts` (solana.com/branding) | the Solana brand kit |
| CoinGlass (both cards) | `public/brands/coinglass.webp` (64 px) | https://cdn.coinglasscdn.com/static/icon_200.png | It is the icon coinglass.com serves as its own site icon. |
| Phoenix | `public/brands/phoenix.svg` | already in `brands.ts` (phoenix.trade) | Phoenix's own mark |

No card falls back to initials.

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

## Figures elsewhere on the landing

The landing once had a numbered "Notes" list at its foot. It is gone. Each figure now links its source inline (`SOURCES` in `app/page.tsx`). This is the full record that list held, checked on December 4, 2026 unless marked.

| Figure on the page | Source | How it was read |
|---|---|---|
| $200M of crypto longs liquidated within five minutes of October's CPI print; $178M in the first hour | [Coinotag on October's CPI print](https://en.coinotag.com/hot-october-cpi-crypto-long-liquidations), November 10, 2026, and [Crypto Briefing's one-hour count](https://cryptobriefing.com/crypto-longs-liquidated-october-cpi/) | both read as search excerpts |
| $716M of crypto futures liquidated in 24 hours around the same release, $589M of it longs | [FXStreet via TradingKey, citing Coinglass](https://www.tradingkey.com/news/cryptocurrencies/262299470-fxstr), November 10, 2026 | |
| $1.11B lost by front-end traders on Hyperliquid, $725M in fees and $226M in liquidations | [Jia, Moallemi, Wang and Zeng, AFT 2026](https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.AFT.2026.36); the split is from the [full paper on SSRN](https://ssrn.com/abstract=7270041) | the SSRN paper was read earlier as a search excerpt |
| About $150B of forced liquidations in 2025, $400M to $500M a day | [CoinGlass 2025 annual report, via ForkLog](https://forklog.com/en/forced-liquidations-in-2025-surpass-150-billion/) and [Bitcoinist](https://bitcoinist.com/crypto-liquidations-150-billion-2025-coinglass/) | read as search excerpts; ForkLog was read in full on December 5 |
| $160.5B of prediction-market volume in the 30 days to December 2 | [DeFi Rate prediction market volume snapshot](https://defirate.com/prediction-markets/volume/snapshot/latest/), December 3, 2026 | |
| US data release times on the week calendar | [US Bureau of Labor Statistics release schedule, December 2026](https://www.bls.gov/schedule/2026/12_sched_list.htm) | |
| Liquidation distances in the leverage explainer | Brace's live model, with [Phoenix's margin math](https://docs.phoenix.trade/phoenix/margin-and-risk/margin-math) (maintenance at half of initial margin) on isolated margin. Every quote is frozen before its event and scored after. | |

## README references

The README's "People who said this should exist" and "The problem" sections
cite more sources than the landing. Each quote was checked word for word on
Dec 8, 2026 against a copy of the page fetched that day (PDF text extracted
for the two papers). None of them is about Brace, and none endorses it.

| Source | How it was read | Caveat |
|---|---|---|
| Galaxy Research, Will Owens, [The Race to Trade Everything](https://www.galaxy.com/insights/research/hyperliquid-hip-4-prediction-markets-polymarket-kalshi-analysis), Jun 9 2026 | Fetched page | About Hyperliquid's HIP-4, not Solana: evidence that perps venues are adding event contracts beside perps |
| Galaxy Research, Will Owens, [The Shape of Prediction Markets to Come](https://www.galaxy.com/insights/research/prediction-markets-leverage-ai-agents-defi), Jan 19 2026 | Fetched page | |
| Hyperliquid, [HIP-4: Outcome markets](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets) | Fetched page and its `.md` version | Undated docs |
| Drift, [Introducing BET](https://web.archive.org/web/20240829153611/https://www.drift.trade/updates/introducing-bet-the-first-capital-efficient-prediction-market-on-solana), Aug 19 2024 | Wayback snapshot of Aug 29 2024 | The live drift.trade URL now returns 404 |
| Vitalik Buterin, via [Decrypt](https://decrypt.co/358165/vitalik-buterin-hedging-on-prediction-markets-could-replace-fiat-currency), Feb 16 2026 | The article, which embeds his X post | The post itself was not fetched. It is about hedging in general, mostly consumer price risk, and it also criticises short-term crypto price bets |
| Solana Foundation, [Build Fully Onchain Perps on Solana](https://solana.com/news/build-onchain-perps), Jun 1 2026 | The [raw MDX source](https://github.com/solana-foundation/solana-com/blob/main/apps/media/content/posts/build-onchain-perps.mdx) | solana.com answers automated clients with HTTP 429 |
| Phoenix, [Risk Warning](https://docs.phoenix.trade/phoenix/margin-and-risk/risk-warning) | Fetched page and its `.md` version | |
| Jia, Moallemi, Wang and Zeng, [Who Loses and Why?](https://drops.dagstuhl.de/storage/00lipics/lipics-vol395-aft2026/LIPIcs.AFT.2026.36/LIPIcs.AFT.2026.36.pdf), AFT 2026 | PDF, text extracted | Hyperliquid data, Mar 2025 to Jun 2026. The authors read "front-end traders" as predominantly retail |
| Carlos Guzman (GSR), via [Decrypt](https://decrypt.co/344452/are-perps-leverage-creating-systemic-risk-crypto-markets), Oct 15 2025 | Fetched page | |
| Decrypt, [Bitcoin Whipsaws as Crypto Liquidations Near $1 Billion](https://decrypt.co/381044/bitcoin-whipsaws-crypto-liquidations-near-1-billion), Oct 15 2026 | Fetched page | CoinGlass data, relayed |
| Decrypt, [Bitcoin Dips Under $70K as Stocks Tumble on Hawkish Fed Hold](https://decrypt.co/361683/bitcoin-dips-under-70k-as-stocks-tumble-on-hawkish-fed-hold-whats-next), Mar 19 2026 | Fetched page | The article also blames whale selling and Middle East tensions |

Left out on purpose: a Federal Reserve working paper on Kalshi's macro
markets (Brace dropped Kalshi), a NY Fed staff report whose headline finding
is that Bitcoin ignores most macro news (its one CPI exception does not
outweigh that), and articles from The Block and Kaiko that could not be
fetched to verify.
