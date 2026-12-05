# World in Brace: odds, Hedge, Floor, positions

[World](https://world.xyz) lists event markets whose outcomes are Solana tokens. Brace uses it in four places:

| Where | What | Code |
|---|---|---|
| Fed page `/e/fed-2026-12-09` | World's `WXFEDTARGET-26DEC` brackets: bid, ask, mid, open interest | `app/_components/world/WorldOdds.tsx` |
| Predictions `/predictions` | one strip: the next Fed decision's top three brackets | same file, `WorldOddsStrip` |
| Neutralize ticket, **Hedge** | buy the Fed bracket that hurts the position: hawkish tail for a long, the dovish side for a short | `useWorldCover.ts`, `WorldCover.tsx` |
| Neutralize ticket, **Floor** | buy the release hour's Down round (Up for a short) on SOL, BTC, ETH, XRP or HYPE (`WX{ASSET}60M`) | same |
| Portfolio `/portfolio`, `/w/<address>` | the wallet's World positions, refreshed after a fill | `WorldPositions.tsx` |

Polymarket, Kalshi and Hyperliquid stay read-only. World is the one venue Brace buys on, in the trader's own wallet.

## The key never leaves the server

The browser talks only to Brace's `/api/world/*`. Those routes call World with `x-api-key` from `WORLD_API_KEY` (`lib/world/client.ts`).
- Without the key, nothing is called. Every surface says "World quotes unavailable: Brace's World API key is pending" and links the market on world.xyz.
- `*.workers.dev` hosts are refused.
- Only https is accepted, except `http://localhost` outside production (the local mock).

| Route | Does |
|---|---|
| `GET /api/world/status` | configured or not, in words |
| `GET /api/world/event/<ticker>` | an event with its markets (10 s cache) |
| `GET /api/world/history/<ticker>?range=1d\|7d\|30d` | probability history |
| `GET /api/world/positions?wallet=` | a wallet's positions (no-store) |
| `POST /api/world/quote` | a Hedge or Floor quote without a wallet (the ticket polls it every 5 s) |
| `POST /api/world/order` | re-quote for the wallet and return the unsigned transaction plus a token binding it to the wallet. 409 if the market changed, or World now pays out less or costs more than the trader accepted (past slippage); 403 if the region gate refuses |
| `POST /api/world/submit` | relay only the order `/order` issued (token), signed by its wallet (ed25519 verified), through World's Lander (`skipPreflight`); on a Lander error, the transaction id still comes back as `expected` |
| `GET /api/world/confirm?sig=&lvbh=` | confirmation on Brace's RPC, and the Solscan link |

## Sizing and wording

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
- Otherwise the ticket asks for the country of residence once (`/api/markets/attest`), as the Kalshi ticket does.

## Fix my odds, option (c)

The order ticket's risk card (`app/trade/_components/RiskCard.tsx`) offers World cover under "Fix my odds": `WorldFix` (`app/_components/world/WorldFix.tsx`), loaded only when the panel opens. It covers the position the order leaves (net of an existing cross position), not the order's own side. On the Fed release it quotes the bracket that hurts that position (Hedge); on a release for SOL, BTC, ETH, XRP or HYPE it quotes that hour's Down round (Up for a short) as a Floor; otherwise it says World has no market. It is sized to pay back that position's margin (the lesser of its collateral and notional ÷ leverage), capped at the quote's max. The payout is held at two significant figures and moves only when the margin moves more than 5%, so mark ticks do not re-quote.

The browser contract is `lib/world/browser.ts`: `quoteWorld`, `orderWorld`, `submitWorld`, `waitWorldConfirmed` and `worldCoverQuote`, the last of which maps a World quote onto the ticket math's `CoverQuote`.
- A React surface can use `useWorldCoverPanel(args)` with `<WorldCoverDetails>` and `<WorldCoverAction>`.
- `args` is `{ kind: "hedge" | "floor", eventId, side, symbol, payoutUsd }`.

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
