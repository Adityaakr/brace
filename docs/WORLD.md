# World in Brace: the prediction-market venue

Brace trades on two venues, both on Solana: [Phoenix](https://phoenix.trade) for perps and [World](https://world.xyz) for prediction markets. World lists markets whose outcomes are Solana tokens. Brace reads them live, prices them and buys them in the trader's own wallet. The other prediction markets Brace shows (Jupiter Prediction Markets first, then Polymarket and Hyperliquid) are odds data only: they are labelled "Odds data" wherever they appear, and nothing is bought on them.

| Where | What | Code |
|---|---|---|
| Trade page `/trade/SOL` (and BTC, ETH, HYPE, XRP) | **World Up/Down rounds**: the open 5-minute, 15-minute and 1-hour round, its price to beat, live Up/Down odds and asks and a countdown. Picking Up or Down opens the round's market view | `app/_components/world/WorldRounds.tsx`, `WorldRoundsServer.tsx` |
| Market view: a dialog anywhere, and its own page `/world/<market>` | **One World market, laid out like world.xyz's market page**: countdown, price to beat and current price, a live price line, past rounds, order book with depth, activity, outcomes and rules, a buy ticket, and Brace AI's summary. See [The market view](#the-market-view) | `app/_components/world/market/`, `app/world/[market]/page.tsx`, `lib/world/view.ts` |
| Landing `/#world` | the same SOL card, live, before sign-in | `app/_components/landing/WorldSection.tsx` |
| Predictions `/predictions` | the SOL rounds card, then **World markets**: World's live markets by World's own categories, each tradeable on World, then the lead question with World's prices first; the odds data sits below as "Also priced on other venues" | `app/predictions/page.tsx`, `WorldBoard.tsx`, `lib/world/board.ts` |
| Event pages `/e/<id>` | "Trade it on World" first (the Fed's `WXFEDTARGET-26DEC` brackets on the Fed page, each opening its market view), then the rounds card for the event's lead asset, then the crowd's odds labelled as data | `WorldOdds.tsx`, `WorldBrackets.tsx`, `app/e/[event]/page.tsx` |
| Neutralize ticket, **Hedge** | buy the Fed bracket that hurts the position: hawkish tail for a long, the dovish side for a short | `useWorldCover.ts`, `WorldCover.tsx` |
| Neutralize ticket, **Floor** | buy the release hour's Down round (Up for a short) on SOL, BTC, ETH, XRP or HYPE (`WX{ASSET}60M`) | same |
| Portfolio `/portfolio`, `/w/<address>` | the wallet's World positions, refreshed after a fill | `WorldPositions.tsx` |
| Landing `/`, How it works, the app's ticker | **"What the crowd expects" strip**: World's live economics, crypto and finance markets first, each linking to the market on world.xyz, then the odds data for questions World does not list | `lib/world/ticker.ts`, `worldTicker()` in `app/_lib/home.ts` |
| Landing event cards, How it works, the app's hero slide | where World lists an event's question (the Fed), "On World" with World's prices and "Trade on World" first; the odds data venue's figure as a small "also priced on" line | `worldFor()` in `app/_lib/home.ts` |
| Brace AI | `get_world_markets`: the open rounds for an asset with the price to beat, odds, asks and settlement rule; the prompt has it lead with World's figure where World prices a question | `lib/ai/tools.ts`, `lib/ai/prompt.ts` |

## World first

Brace trades on World, so wherever World lists a market, World's own price leads, with its mark and a way to trade it. Jupiter, Polymarket and Hyperliquid still feed the odds and hedge sizing, and they still answer the questions World does not list. In the UI they appear as small "also priced on" references or as gap-fill, each labelled with its source and as read-only data. No figure is moved from one source to another.

- **`/predictions`** opens with the SOL rounds card, then the **World markets** board: one tab per World category (Economics, Finance, Crypto, Politics, Culture, Sports, in that order; a category World does not answer for is left out). Each tab holds up to six cards, ordered by World's volume, with the question Brace also prices (the next Fed meeting) first. A card shows the likeliest quoted outcomes with World's mid and its YES ask ("buy 98¢"). A strike ladder such as the CPI peak shows the rungs nearest even odds, low strike to high. A card also shows open interest, volume and when the market resolves. Where Jupiter or Polymarket price the same question, the card adds "Also priced on Jupiter 25 bps increase 98%". Its button is "Trade on World": to World's brackets on the event page when Brace has one (the Fed), each opening its market view, else the market on world.xyz. Up/Down rounds stay on the rounds card. On a phone, a tab's cards swipe sideways. The tabs are radios styled with CSS `:has`, with no script.
- **The lead question** ("Next to resolve"): when World lists it, World's outcomes, asks, open interest and volume lead, with a "Trade on World" button. The odds data venue follows as "Also priced on". The 7-day chart keeps its real source in its caption ("Jupiter (odds data)"), because World's figures are a live read, not that history.
- **The other venues' list** is titled "Also priced on other venues", tagged "Odds data · read only". A row for a question World also lists shows World's mark first.
- **Landing:** the hero logo row names only where you trade (Phoenix, World, Solana, Privy, Solflare, Phantom); the odds data sources are named in the Sources section and wherever their numbers appear. An event card for a question World lists reads "On World".
- **Without a World key** (CI, forks) or **when World does not answer within 2.5 s**, the board says so in words and links to world.xyz, with no number. The odds data list still shows.
- **Code:** `lib/world/board.ts` is pure: the categories, cards, ladder order, dedupe of repeated meetings and the Brace catalog link (`WXFEDTARGET` → `fed`). `app/_lib/worldboard.ts` reads it on the server (`WorldClient.categoryEvents`, 30 s cache shared with the strip). `app/_components/predictions/WorldBoard.tsx` renders it.
- **Tested:** `lib/world/board.test.ts` runs against World's listings recorded Dec 8, 2026 (`__fixtures__/ticker-events.json`). The checks cover category order, the Fed leading economics with its catalog link, no rounds, nothing unquoted, the cap and the rest count, ladder strike order and closed markets dropped. `e2e/predictions.spec.ts` covers the board with a key (tabs switch the grid; World sits above the other venues) and without one (the board says why and shows no number). `e2e/smoke.spec.ts` checks the hero has no odds-data row.

## The crowd strip

The landing's "What the crowd expects" strip leads with World. `worldTicker()` (`app/_lib/home.ts`) reads `GET /api/v1/events?category=…&status=active&withNestedMarkets=true` for `economics`, `crypto` and `finance` in parallel, through `WorldClient.categoryEvents` (30 s cache per instance, no stale fallback). The page waits at most 2.5 s; it runs alongside the other home reads, so it adds no round trip in the browser. `lib/world/ticker.ts` (pure) maps each event to one line:

| World event | Line | Example (Dec 8, 2026) |
|---|---|---|
| One market | `Yes` and its odds | S&P 500 Finishes 2026 Positive · Yes 85% |
| Exclusive outcomes | the likeliest at its own mid | Fed Decision, December 2026 · 25 bps increase 97% |
| Ranges of one number | most likely bucket and the median (renormalised) | S&P 500 Year-End 2026 Close · Most likely 7,200 to 7,399.99 (22%) |
| Independent thresholds | the rung nearest even odds | US Inflation 2026 Peak (CPI YoY) · Above 4.5% 3% |
| Hourly Up/Down round (SOL, BTC, ETH, HYPE, XRP) | Up odds and the price to beat | SOL up or down this hour · Up 53%, to beat $60.30 |

- **Quotes:** the YES mid, else both NO sides, else the one YES side. A lone NO quote is ignored: World leaves half-cent NO asks on markets nobody trades. Where an event has two-sided YES books, only those are read, so the ~1¢ asks on far buckets do not outweigh the traded ones. An event with nothing quoted is left out.
- **Left out:** 5- and 15-minute rounds, which sit near 0% or 100% within minutes; rounds on assets Brace does not trade; a round in its last minute; sports, weather, culture and politics.
- **Order:** economics with the next Fed decision first, then crypto, then finance, by World's traded volume. At most 22 World lines, then Jupiter, Polymarket and Hyperliquid.
- **Dedupe:** another source's line is dropped when World asks the same question. That means the same catalog key resolving within three days of World's (World's `WXFEDTARGET` meeting against the crowd's `fed`), or the same title. World's figure wins.
- **World failing:** one line, "World markets · Source unavailable", and every other source still shows. **No key** (CI, previews): no World line at all.
- **Motion:** the loop time follows the text length (about 45 px/s). The second copy of the row is the same width as the first, so the loop has no jump. Nothing loads after first paint, so there is no layout shift.
- **Tested:** `lib/world/ticker.test.ts` checks mapping, ordering, round filtering and dedupe against World listings recorded on Dec 8, 2026 (`lib/world/__fixtures__/ticker-events.json`). Locally, with the key, without it, and with World unreachable (desktop and phone, CLS 0), the strip showed 22 World lines then 8 others; the Jupiter Fed line was dropped for World's; and it showed "Source unavailable" plus the 11 other sources.

## Up/Down rounds

World runs a round every 5 minutes, 15 minutes and hour for SOL, BTC, ETH, HYPE and XRP: series `WX{ASSET}{5|15|60}M`, events `{series}-{YYMMMDDHHMM}`, one market per event (`{event}-{N}`). Brace reads them in `lib/world/updown.ts` (client-safe shapes) and `WorldClient.rounds()` (`/api/v1/events?seriesTicker=…&status=active&withNestedMarkets=true`, 4 s cache, the three windows in parallel; a window World fails on is left out rather than failing the card).

- **Price to beat:** the market's `metadata.open_price`, the Chainlink open, in units of 1e-11 USD (`chainlinkUsd`). Brace falls back to the number in the subtitle when metadata is missing.
- **Settlement, stated on every card and ticket:** "Settles on the Chainlink SOL/USD 60-second average (Data Streams). Up wins if the close is at or above the open." Winners auto-redeem in CASH, World's settlement token; each winning contract pays $1.
- **Buying:** Up buys YES, Down buys NO, in the market view's ticket, through the same quote → order → sign → Lander path as Hedge and Floor (kind `updown` on `/api/world/quote` and `/api/world/order`). The server refuses a round that is not a World round ticker, not active, or under 20 s from its close (`ROUND_LAST_CALL_MS`).
- **When a round closes** the card re-reads `/api/world/rounds` and moves to the next one.

## Live prices: a server relay

World's price websocket needs the API key, so the browser never opens it. `lib/world/stream.ts` keeps **one** upstream socket per server instance (`wss://api.world.xyz/api/v1/ws`, channel `world_prices`, `x-api-key` header) and fans ticks out to browsers over server-sent events from `GET /api/world/stream?tickers=…`.

- Subscriptions are reference-counted per ticker; the last tick is replayed to a new listener, so a card is live at once.
- World repeats an unchanged quote every slot (about 400 ms). The hub forwards a tick only when a price moved, so idle rounds cost the browser nothing (see docs/PERF.md).
- Reconnects back off from 500 ms to 15 s with jitter and re-subscribe; the socket closes 20 s after its last listener leaves.
- Limits: 16 tickers per browser stream, World market tickers only (`WX…-<event>-<market>`; anything else is a 400 before World is touched), 400 per hub. The SSE response lives 240 s (`maxDuration` 300); `EventSource` reconnects on its own (`retry: 2000`). A heartbeat comment every 15 s keeps proxies from closing it. The card closes the stream while the tab is hidden.

## The market view

Every World buy in Brace happens in one place: the market view. It opens as a dialog over the page (centred on desktop, a full-height sheet on phones) from a round's Up or Down on any rounds card, from a Fed bracket on the event page, and from "Market details: book, fills, rules" in the Hedge and Floor tickets. The same view is a page at `/world/<ticker>` (`/world/WXSOL5M-26DEC081430-5`), or `/world/<asset>-<window>` (`/world/sol-15m`, `btc-1h`) for whichever round is open; the dialog's **Open page** and **Copy link** give that address. The page renders the market on the server when World answers within 1.5 s, and 404s for anything Brace does not offer: the five assets' rounds and the events Brace links to a release.

| Part | What it shows | From |
|---|---|---|
| Header | asset mark, title, 5m / 15m / 1h switch and asset select (rounds), a countdown to the close | World market and event |
| Figures | price to beat, current price with its change, the Up (or Yes) odds and what a share pays, open interest, volume | price to beat: `metadata.open_price`, the Chainlink open; current price: **Phoenix's mark** (see below); the rest: World market |
| Price line | a round: the Phoenix mark through the round (1-minute candles, then the live mark once a second) against the dashed price-to-beat line, with a live tag. An event market: World's Yes probability over 7 days | Phoenix candles and mark feed; World `percentage-history` |
| Past rounds | the series' last six results as Up/Down chips, then **Now** | World `events?status=finalized` |
| Order book | World's top of book for either outcome (ask, spread, mid, bid with sizes), then **Depth to buy**: what $5, $25, $100, $500 and $2,000 would fill at, average and marginal price per share | `/orderbook`; depth: World's Order API quoted at each size, nothing sent |
| Activity | fills newest first ("Bought 2.2 Down $1.00 (45.5¢) 23s ago"), each linking Solscan, then "See more" | World `/trades/by-market` |
| Outcomes, Rules | the event's other markets (a Fed bracket's siblings); World's rules rendered from its templates, with the resolution source | World market and event |
| Ticket | Buy and Sell tabs, the outcome with its live ask, an amount with $5 / $50 / $100 / Max (the wallet's USDC) and Clear, then shares, average price, fees, price against the top ask and World's route impact, the slippage limit, and what it pays if it wins | `/api/world/quote`, sized by spend |
| Brace AI summary | always on, beside the ticket: see [AI.md](AI.md#the-summary-card) | `/api/ai/brief` |

**The ticket.** It quotes by spend: `spendUsd` (and `outcome` for a bracket's No) on `/api/world/quote` and `/api/world/order` send that many dollars to World's Order API, uncapped by the top of the book because World's AMM fills past it. Before asking World it checks the amount: at least $1, at most $25,000 per order, and no more than the connected wallet's USDC. Fees are inside World's price (World returns no fee field). The one button connects a wallet, then buys through the path in [Buying](#buying). **Sell** shows what the wallet holds of the market and what World bids for it, and links to world.xyz to sell: Brace builds buys only.

**Where you live, once.** The residence question appears only when the trader presses buy and the server has no residence on record. It is a searchable country list (type a name or a code). Countries World does not serve stay in the list, marked "World not offered", and cannot be confirmed. The answer goes to `/api/markets/attest` (a signed cookie) and is prefilled on this device afterwards. A request from a restricted IP country never sees a buy button or a world.xyz link.

**Steady layout.** Every live figure sits in a box that keeps its size, the chart and book have fixed heights with skeletons while loading, and ticks only change text, so nothing on the view moves as prices stream.

| Route | Does |
|---|---|
| `GET /api/world/market/<ticker or asset-window>` | the whole view: market, book, the last 40 fills, history, the event, past rounds, Phoenix spot (`?spot=0` leaves it out), and `missing`, the reads that failed (`s-maxage=2`) |
| `GET /api/world/market/<ticker>/depth?outcome=yes\|no` | the depth ladder; sizes World routes nothing for are listed as `refused` (`s-maxage=5`, shared for 5 s per server) |

**What World's API does not give** (checked Dec 8, 2026), and what Brace does instead:
- **No live spot price for the asset.** World settles on Chainlink and publishes only the open (`open_price`) and, after the close, the close. The "Current price" and the price line are Phoenix's mark, labelled as such; the settlement is still Chainlink's 60-second average.
- **One level of book.** `/orderbook` returns the best bid and ask per outcome. The depth table is World's own Order API asked for growing spends, which is what an order would actually get, AMM included.
- **No fee field.** World's quotes carry fees inside the price (`platformFee` is null), so the ticket says "Included in price".
- **Volume.** A round's `volume24hFp` is often 0 while trades happen; Brace shows `volume`, the market's total.
- **Fills by market.** `/trades?marketTicker=` answers 500; `/trades/by-market/<ticker>` works, and is what Brace reads.
- **Selling.** Brace does not build sell orders yet; the Sell tab says so and links World.

## Units

World sends volume and open interest in 6-decimal base units (USDC), timestamps in Unix seconds, and Chainlink prices in 1e-11 USD. The Fed market's bracket name is in `title`; its `yesSubTitle` is a bare "Yes", which Brace ignores.

## Region

World's restricted list (the US and its territories plus 34 jurisdictions, `WORLD_RESTRICTED` in `lib/markets/geo.ts`) is enforced on the server:
- The rounds card renders with its odds but no buy buttons and no world.xyz link for a request from a restricted IP country or attested residence (`worldRegionBlock()`).
- `/api/world/quote` and `/api/world/order` refuse with 403 before calling World.
- Otherwise the ticket asks for the country of residence once (`/api/markets/attest`).

## The key never leaves the server

The browser talks only to Brace's `/api/world/*`. Those routes call World with `x-api-key` from `WORLD_API_KEY` (`lib/world/client.ts`).
- Without the key, nothing is called. The rounds cards and the landing section are not rendered at all; Hedge, Floor and positions say "World quotes are off on this deployment: no World API key is set." and link the market on world.xyz.
- `*.workers.dev` hosts are refused.
- Only https is accepted, except `http://localhost` outside production (the local mock).

| Route | Does |
|---|---|
| `GET /api/world/status` | configured or not, in words |
| `GET /api/world/rounds?asset=SOL` | the open 5-minute, 15-minute and 1-hour rounds (`s-maxage=2`) |
| `GET /api/world/stream?tickers=A,B` | server-sent events: `ready`, then each ticker's last tick and a `tick` per price change, `down` if World's socket refuses; heartbeat every 15 s |
| `GET /api/world/event/<ticker>` | an event with its markets (10 s cache) |
| `GET /api/world/history/<ticker>?range=1d\|7d\|30d` | probability history |
| `GET /api/world/positions?wallet=` | a wallet's positions (no-store) |
| `POST /api/world/quote` | a Hedge, Floor or Up/Down quote without a wallet (the ticket polls it every 5 s) |
| `POST /api/world/order` | re-quote for the wallet and return the unsigned transaction plus a token binding it to the wallet. 409 if the market changed, or World now pays out less or costs more than the trader accepted (past slippage); 403 if the region gate refuses |
| `POST /api/world/submit` | relay only the order `/order` issued (token), or that order plus what wallets add when they sign (with `order`, the unsigned transaction back), signed by its wallet (ed25519 verified), through World's Lander (`skipPreflight`); `wallet-modified` (400) for any other change; on a Lander error, the transaction id still comes back as `expected` |
| `GET /api/world/confirm?sig=&lvbh=` | confirmation on Brace's RPC, and the Solscan link |

## Sizing and wording (Hedge, Floor)

- **Size:** the payout covers the margin at risk through the release. That is the position's whole margin when the model's stress move reaches liquidation, else the loss that move would cause (`Ticket.worstCaseWithout`). It is capped at the size on the top of World's book; the ticket then says "capped at the book's size".
- **The line the trader reads:** "Pay $0.55 to get $25.00 back if the Fed's decision is “50+ bps increase”." It is followed by the price per contract, the max size, and the quote's age.
- **Hedge caveat, always shown:** it pays on the Fed's decision, not on the price move.
- **Floor caveat:** it pays on the hour's direction, not on reaching the liquidation price.
- **No round:** without an hourly round covering the release yet, the ticket says "No World market for this window yet". World lists each round shortly before it opens.
- **Stale quotes:** a quote older than 15 s disables the buy until the next one lands (`QUOTE_TTL_MS`), timed from when the browser received it (a skewed clock cannot keep it buyable). A quote for other inputs than the ones now set (bracket, size, kind) also disables the buy until the re-quote lands.

## Buying

1. `orderWorld`: the server re-quotes with the wallet and checks the region, the market and both sides of the price (cost and payout) against what the trader accepted. World builds the transaction: USDC in, outcome tokens out (CASH settlement). The server returns it with a token: `<expiry>.<sha256 of the message>.<HMAC>` under `BRACE_ATTEST_SECRET`, good for two minutes. Set that secret on every deployment that sells World cover, previews included: without it each server instance makes its own, and a `/submit` that lands on another instance than its `/order` is refused.
2. The wallet signs. It may change the transaction as it does (see [Wallets that change the order](#wallets-that-change-the-order)).
3. `submitWorld` sends the signed bytes and the unsigned order back. The server checks the token is Brace's, unexpired and for this wallet; that the message is the one it issued, or that order plus only what wallets add when they sign; that the wallet's ed25519 signature verifies; and that only World's slot is empty. Then it calls Lander `sendTransaction`. Nothing else can be pushed through Lander under Brace's key.
4. `waitWorldConfirmed` polls `/api/world/confirm` until the transaction is confirmed, expired or failed. The ticket links Solscan and the portfolio's World list refreshes.

**Lost answers:** once the wallet has signed, the buy button comes back only on a definitive answer: confirmed, failed on chain, expired by block height, or a refusal Brace made before relaying (`bad-request`, `bad-signed`, `wallet-modified`, `blocked`). Once the relay has started, `/submit` answers any error (a Lander 4xx or 5xx, a timeout) as `send-unknown` with the transaction id as `expected` when known. The browser confirms by that id, or by the id read from the signed bytes (`sendOutcome` in `lib/world/browser.ts`). While unresolved, every World ticket on the page shows "Not confirmed yet" with Solscan and **Check again**. When no id is known (World signs first) or World gave no block height, the buy is held 2.5 minutes, longer than a blockhash lives, and the ticket points to World positions. The state is page-wide (`useSyncExternalStore` in `useWorldCover.ts`): one buy at a time across Fix my odds and the Neutralize drawer, a ticket mounted earlier learns of a send, and "Buy again" clears only the send it shows. Confirmation reads the block height before the status, searches transaction history, and never calls a transaction seen in a block expired. The wallet's signature is awaited for at most two minutes (the order token's life), and `/order` and `/submit` time out (20 s, 45 s), so a hung wallet or request cannot freeze World buying on the page.

### Wallets that change the order

Wallets change a transaction when they sign it. Phantom rebuilds the message to add [Lighthouse](https://docs.phantom.com/developer-powertools/lighthouse) guard assertions, and wallets may set their own priority fee or a newer blockhash. Until Dec 8 2026 `/submit` required World's bytes unchanged, so those buys stopped at "The signed transaction is not the order World built (your wallet may have changed it). Nothing was sent." World's order already carries both compute-budget instructions (we ask for `prioritizationFeeLamports=auto` and `dynamicComputeUnitLimit=true`), so Phantom's own priority fee, which it adds only when a transaction sets none, does not apply. That leaves Lighthouse and wallets that replace the fee or blockhash.

Now the browser sends back the unsigned order `/order` issued. Its sha256 must match the token, so it cannot be forged. When the signed message differs, `walletChangesFrom` (`lib/world/land.ts`) reads the lookup tables (one RPC call, only on this path) and allows the message only when:

- the signers are the same, in the same slots: the wallet pays and signs first, World's Lander signs last;
- every World instruction is there, in order and unchanged: program, each account and its write flag, and data;
- anything else is a compute-budget instruction (a priority fee), a Lighthouse assertion or a memo, and none of them names World's signer.

A newer blockhash is allowed. `/submit` then returns a height bound (the current block height plus 150), and the ticket confirms against it instead of the order's. Anything else is refused before Lander with the code `wallet-modified` and a sentence that names the change ("Your wallet added an instruction World's order does not allow (program 1111…1111)…"). Nothing is sent, and the buy button reads **Sign again**, which re-quotes and asks the wallet again.

How it was checked (Dec 8 2026):

- `lib/world/land.test.ts` runs on a real World order (`lib/world/__fixtures__/order-v0.ts`, read from bracemarkets.com for a throwaway wallet and never signed or sent). It covers a Phantom-style rebuild with a Lighthouse assertion, a changed priority fee and a new blockhash, all relayed. It also covers changed data, a changed account, a changed write flag, a removed World instruction, an added System transfer, a guard that names Lander, an added signer and a swapped fee payer, all refused.
- On the live site after 601e9fdd deployed, a fresh live order rebuilt with a Lighthouse assertion passed the deployed check, run locally against mainnet lookup tables. The live `/api/world/submit` refused an added System transfer and a changed World instruction with `wallet-modified` before Lander. In a real browser (desktop and a Pixel 7 profile) the ticket showed the reason and **Sign again · $1.00**.
- Not tested: Lander co-signing a message a wallet changed. That would mean sending a real order. World's docs do not say whether Lander accepts one: its browser recipe posts the wallet's bytes to Lander unchecked. If Lander refuses, the ticket shows World's answer and confirms by id as for any send error.

**Region:**
- An IP in a World-restricted country gets a refusal with no link.
- Otherwise the ticket asks for the country of residence once (`/api/markets/attest`).

## Fix my odds, option (c)

The order ticket's risk card (`app/trade/_components/RiskCard.tsx`) offers World cover under "Fix my odds": `WorldFix` (`app/_components/world/WorldFix.tsx`), loaded only when the panel opens. It covers the position the order leaves (net of an existing cross position), not the order's own side. On the Fed release it quotes the bracket that hurts that position (Hedge); on a release for SOL, BTC, ETH, XRP or HYPE it quotes that hour's Down round (Up for a short) as a Floor; otherwise it says World has no market. It is sized to pay back that position's margin (the lesser of its collateral and notional ÷ leverage), capped at the quote's max. The payout is held at two significant figures and moves only when the margin moves more than 5%, so mark ticks do not re-quote.

The browser contract is `lib/world/browser.ts`: `quoteWorld`, `orderWorld`, `submitWorld`, `waitWorldConfirmed` and `worldCoverQuote`, the last of which maps a World quote onto the ticket math's `CoverQuote`.
- A React surface can use `useWorldCoverPanel(args)` with `<WorldCoverDetails>` and `<WorldCoverAction>`. The details carry a link into the market view; the residence question appears only after the trader presses buy.
- `args` is `{ kind: "hedge" | "floor" | "updown", eventId, side, symbol, payoutUsd, market? }`; `updown` needs `market`, the round's ticker.

## The Hedge section and the deck

- **Event page.** World's brackets are a list of buttons, each with its odds as a bar and its ask; one opens that bracket's market view. A line under them names the hedge for each side ("Long: Yes on “50+ bps increase”", "Short: Yes on “No change”"), each opening its bracket.
- **Trade deck.** The crowd card opens with World's own market on the event (`DeckEvent.world`, read in `loadDeck` within the deck's 1.2 s budget) and a "Hedge on World" link to that section; the odds data stays below it.
- **Rounds card.** One to three open rounds share the row; the header says the trade executes on World and settles on Solana in the trader's wallet.

## Local development without a key

```bash
pnpm world:mock     # http://localhost:4599: the documented shapes from lib/world/__fixtures__, never sends anything
WORLD_API_KEY=mock WORLD_API_URL=http://localhost:4599 WORLD_QUOTE_URL=http://localhost:4599 \
  WORLD_LANDER_URL=http://localhost:4599/lander BRACE_DEV_COUNTRY=IN pnpm start
```

The mock's Lander refuses every transaction and `/order` returns a placeholder, so a buy fails at signing. Everything up to that point is real code.

## Environment

| Variable | For |
|---|---|
| `WORLD_API_KEY` | **Required for live World.** Read on the server only. |
| `WORLD_API_URL`, `WORLD_QUOTE_URL`, `WORLD_LANDER_URL` | Overrides; default `https://api.world.xyz`, `https://quote-api.world.xyz`, `https://lander.world.xyz` |
| `WORLD_FEE_ACCOUNT`, `WORLD_FEE_SCALE` | Optional platform fee on orders |
| `BRACE_WORLD` | `0` forces World off even with a key; `1` turns the venue-agnostic markets engine's World provider on with fixtures |
| `WORLD_WS_URL` | Override for the price websocket; default `wss://api.world.xyz/api/v1/ws` |
| `BRACE_ATTEST_SECRET` | **Required to buy in production** (16+ chars): signs the residence cookie and the order token. Without it the residence check answers 503 "Buying is switched off on this deployment" (it was unset on the live project until Dec 8, so Check failed). |

## Where World differs from its docs

- The docs list the price websocket on the Order API host too. `wss://quote-api.world.xyz/api/v1/ws` refuses the upgrade (no 101); `wss://api.world.xyz/api/v1/ws` works, so Brace uses it.
- Volume and open interest are base units, not dollar strings, and Fed brackets carry their name in `title`, not `yesSubTitle` (both fixed in `lib/world/parse.ts`, with fixtures recorded from the live API).
