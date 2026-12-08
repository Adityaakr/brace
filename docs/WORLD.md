# World in Brace: the prediction-market venue

Brace trades on two venues, both on Solana: [Phoenix](https://phoenix.trade) for perps and [World](https://world.xyz) for prediction markets. World lists markets whose outcomes are Solana tokens. Brace reads them live, prices them and buys them in the trader's own wallet. The other prediction markets Brace shows (Jupiter Prediction Markets first, then Polymarket and Hyperliquid) are odds data only: they are labelled "Odds data" wherever they appear, and nothing is bought on them.

| Where | What | Code |
|---|---|---|
| Trade page `/trade/SOL` (and BTC, ETH, HYPE, XRP) | **World Up/Down rounds**: the open 5-minute, 15-minute and 1-hour round, its price to beat, live Up/Down odds and asks, a countdown, and a ticket that buys Up or Down in the wallet | `app/_components/world/WorldRounds.tsx`, `WorldRoundsServer.tsx` |
| Landing `/#world` | the same SOL card, live, before sign-in | `app/_components/landing/WorldSection.tsx` |
| Predictions `/predictions` | the SOL rounds card and the Fed strip, above the odds data | `app/predictions/page.tsx` |
| Event pages `/e/<id>` | "Trade it on World" first (the Fed's `WXFEDTARGET-26DEC` brackets on the Fed page), then the rounds card for the event's lead asset, then the crowd's odds labelled as data | `WorldOdds.tsx`, `app/e/[event]/page.tsx` |
| Neutralize ticket, **Hedge** | buy the Fed bracket that hurts the position: hawkish tail for a long, the dovish side for a short | `useWorldCover.ts`, `WorldCover.tsx` |
| Neutralize ticket, **Floor** | buy the release hour's Down round (Up for a short) on SOL, BTC, ETH, XRP or HYPE (`WX{ASSET}60M`) | same |
| Portfolio `/portfolio`, `/w/<address>` | the wallet's World positions, refreshed after a fill | `WorldPositions.tsx` |
| Landing `/`, How it works, the app's ticker | **"What the crowd expects" strip**: World's live economics, crypto and finance markets first, each linking to the market on world.xyz, then the odds data for questions World does not list | `lib/world/ticker.ts`, `worldTicker()` in `app/_lib/home.ts` |
| Brace AI | `get_world_markets`: the open rounds for an asset with the price to beat, odds, asks and settlement rule | `lib/ai/tools.ts` |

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
- **Buying:** Up buys YES, Down buys NO, through the same quote → order → sign → Lander path as Hedge and Floor (kind `updown` on `/api/world/quote` and `/api/world/order`). The server refuses a round that is not a World round ticker, not active, or under 20 s from its close (`ROUND_LAST_CALL_MS`).
- **When a round closes** the card re-reads `/api/world/rounds` and moves to the next one.

## Live prices: a server relay

World's price websocket needs the API key, so the browser never opens it. `lib/world/stream.ts` keeps **one** upstream socket per server instance (`wss://api.world.xyz/api/v1/ws`, channel `world_prices`, `x-api-key` header) and fans ticks out to browsers over server-sent events from `GET /api/world/stream?tickers=…`.

- Subscriptions are reference-counted per ticker; the last tick is replayed to a new listener, so a card is live at once.
- World repeats an unchanged quote every slot (about 400 ms). The hub forwards a tick only when a price moved, so idle rounds cost the browser nothing (see docs/PERF.md).
- Reconnects back off from 500 ms to 15 s with jitter and re-subscribe; the socket closes 20 s after its last listener leaves.
- Limits: 16 tickers per browser stream, World market tickers only (`WX…-<event>-<market>`; anything else is a 400 before World is touched), 400 per hub. The SSE response lives 240 s (`maxDuration` 300); `EventSource` reconnects on its own (`retry: 2000`). A heartbeat comment every 15 s keeps proxies from closing it. The card closes the stream while the tab is hidden.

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
| `POST /api/world/submit` | relay only the order `/order` issued (token), signed by its wallet (ed25519 verified), through World's Lander (`skipPreflight`); on a Lander error, the transaction id still comes back as `expected` |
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
2. The wallet signs.
3. `submitWorld`: the server checks the token is Brace's, unexpired and for this wallet; that the message is byte-for-byte the one it issued; that the wallet's ed25519 signature verifies; and that only World's slot is empty. Then it calls Lander `sendTransaction`. Nothing else can be pushed through Lander under Brace's key.
4. `waitWorldConfirmed` polls `/api/world/confirm` until the transaction is confirmed, expired or failed. The ticket links Solscan and the portfolio's World list refreshes.

**Lost answers:** once the wallet has signed, the buy button comes back only on a definitive answer: confirmed, failed on chain, expired by block height, or a refusal Brace made before relaying (`bad-request`, `bad-signed`, `blocked`). Once the relay has started, `/submit` answers any error (a Lander 4xx or 5xx, a timeout) as `send-unknown` with the transaction id as `expected` when known. The browser confirms by that id, or by the id read from the signed bytes (`sendOutcome` in `lib/world/browser.ts`). While unresolved, every World ticket on the page shows "Not confirmed yet" with Solscan and **Check again**. When no id is known (World signs first) or World gave no block height, the buy is held 2.5 minutes, longer than a blockhash lives, and the ticket points to World positions. The state is page-wide (`useSyncExternalStore` in `useWorldCover.ts`): one buy at a time across Fix my odds and the Neutralize drawer, a ticket mounted earlier learns of a send, and "Buy again" clears only the send it shows. Confirmation reads the block height before the status, searches transaction history, and never calls a transaction seen in a block expired. The wallet's signature is awaited for at most two minutes (the order token's life), and `/order` and `/submit` time out (20 s, 45 s), so a hung wallet or request cannot freeze World buying on the page.

**Region:**
- An IP in a World-restricted country gets a refusal with no link.
- Otherwise the ticket asks for the country of residence once (`/api/markets/attest`).

## Fix my odds, option (c)

The order ticket's risk card (`app/trade/_components/RiskCard.tsx`) offers World cover under "Fix my odds": `WorldFix` (`app/_components/world/WorldFix.tsx`), loaded only when the panel opens. It covers the position the order leaves (net of an existing cross position), not the order's own side. On the Fed release it quotes the bracket that hurts that position (Hedge); on a release for SOL, BTC, ETH, XRP or HYPE it quotes that hour's Down round (Up for a short) as a Floor; otherwise it says World has no market. It is sized to pay back that position's margin (the lesser of its collateral and notional ÷ leverage), capped at the quote's max. The payout is held at two significant figures and moves only when the margin moves more than 5%, so mark ticks do not re-quote.

The browser contract is `lib/world/browser.ts`: `quoteWorld`, `orderWorld`, `submitWorld`, `waitWorldConfirmed` and `worldCoverQuote`, the last of which maps a World quote onto the ticket math's `CoverQuote`.
- A React surface can use `useWorldCoverPanel(args)` with `<WorldCoverDetails>` and `<WorldCoverAction>`.
- `args` is `{ kind: "hedge" | "floor" | "updown", eventId, side, symbol, payoutUsd, market? }`; `updown` needs `market`, the round's ticker.

## The Hedge section and the deck

- **Event page.** Below World's brackets, `WorldHedge` (`app/_components/world/WorldHedge.tsx`) is the same flow outside the ticket: the trader says which side they hold and what the hedge should pay ($25, $100 or $500); Brace quotes the bracket that pays when the decision goes against that side, and the residence check and the buy run in place. The bracket picker is a radio list with each bracket's odds as a bar.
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
