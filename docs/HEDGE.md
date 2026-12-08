# Hedge and Neutralize

`/hedge` and `/hedge/neutralize` explain the two ways through a scheduled
release with a leveraged Phoenix perp, price them on a position, and hand off
to the same tickets the rest of the app signs with. The pages add no new
pricing: every figure comes from the Neutralize plays in
[`lib/trade/plays.ts`](../lib/trade/plays.ts) and the liq-odds engine in
[`lib/odds/`](../lib/odds/). Liq odds are modeled and labelled "Modeled".

| Tab | In one sentence | Methods | Venue |
|---|---|---|---|
| Hedge | Keep the position at full size and buy a World contract that pays if the release goes against you | Decision hedge (a World event bracket), Hourly floor (a World Up/Down round) | World |
| Neutralize | Shrink the position's own risk before the print and put it back after the window | Timeout (cut leverage), Go flat (Timeout to 0x), Shield (move cross margin into the isolated position) | Phoenix |

## What the page shows

For the chosen method and release, top to bottom:

1. **Step by step**: your position, the release risk (time, countdown, liq
   odds through it, the 3σ move), the action, and the outcome (liq odds and
   the 3σ worst case, before → after).
2. **Payoff chart and scenario table**: P&L through the window at −3σ, −1σ,
   0, +1σ and +3σ, held as it is and with the method; for a Decision hedge,
   also with the outcome landing. A touch of the liquidation price loses the
   whole margin, so the curves step at each liquidation price.
3. **The plan**: the exact legs with their times in ET, line-by-line fees
   (Phoenix taker fee, builder fee, price impact on the live book, Solana
   network, or the World premium), what happens after the release, and the
   ticket's caveats.
4. **The action**:
   - Hedge and Floor buy on World through the same `WorldCoverAction` as the
     Neutralize ticket, behind the server-side region gate. With no World key,
     the page says World quotes are off and offers no buy.
   - Timeout, Go flat and Shield open the Neutralize ticket on that play. The
     ticket simulates every leg before the wallet signs.
   - Signing uses the connected wallet from `lib/wallet/store` (Privy or
     Wallet Standard). Nothing here signs for a user.
5. **Worked examples**: three sample positions per tab on live markets, such
   as "SOL long 20x into the Fed" (Decision hedge) or "BTC long 20x into CPI"
   (Go flat). Each opens in the calculator.
6. **Check it**: links to receipts, accuracy, the on-chain record,
   [TRADE.md](TRADE.md) and [TIMEOUT.md](TIMEOUT.md).

## Your position or a sample

- **Your own position**: with a saved book (the `brace_book` cookie) or
  `?a=<address>`, the page lists that book's open Phoenix positions. `?pos=`
  picks one, priced from Phoenix's live account and book, as `/w/…/n/…` does.
- **A sample**: with no book, or a book with no open positions, the page
  prices a sample on the live Phoenix market. A sample is an isolated position
  opened at the mark, with as much again idle in cross for Shield. It is
  labelled "Sample" and carries `demo: true`, so it can never be signed. Its
  market, side, leverage and margin come from the URL
  ([`lib/trade/sample.ts`](../lib/trade/sample.ts)).

The default sample is SOL long 20x with $1,000 of margin. At 10x a release's
3σ move rarely reaches the liquidation price, so 20x shows what the section is
for.

## URL parameters

| Param | Meaning |
|---|---|
| `sym`, `side`, `lev`, `margin` | The sample: market, `long` or `short`, leverage (capped at the market's max), margin in USD |
| `a`, `pos` | A book address and one of its positions |
| `e` | The release, by event id. Defaults to the next Fed with a World market for a Decision hedge, otherwise the next release that moves the market |
| `m` | `hedge`, `floor`, `timeout`, `flat` or `shield` |
| `t` | The Timeout target leverage |

Method and target change in place. The position and release reprice on the
server.

## Links in

- The header's **Hedge** section, between Portfolio and Proof.
- Landing, the "How it works" step.
- Portfolio position cards (**Payoffs**, after Neutralize and Hedge).
- Event pages, next to the World odds and your book.

## Go flat and the 0x target

"Neutralize to 0 delta" is Timeout with a 0x target: a reduce-only close of
the whole size before the print, then a reopen after the window. The engine
already priced a 0x target (`timeoutTicket` with `targetLeverage: 0`). The
Neutralize ticket's slider now goes to 0, and its presets start with "Flat".
`?lev=0` on `/w/…/n/…` opens it there.

## Tests

- [`app/hedge/payoff.test.ts`](../app/hedge/payoff.test.ts) checks the
  scenario payoffs against the tickets. The 3σ worst case matches
  `worstCase`/`worstCaseWithout`. Go flat sells and buys back the full size,
  with nothing at risk through the print. Shield doubles the collateral. Hedge
  pays only when the outcome lands. The floor pays on the side against the
  position, and a missing quote prices no cover. The curves step at each
  liquidation price.
- [`lib/trade/sample.test.ts`](../lib/trade/sample.test.ts) checks URL
  parsing and caps, the sample's size and margin, and that it is a demo seed
  that no wallet owns.
- [`e2e/hedge.spec.ts`](../e2e/hedge.spec.ts) covers the labelled sample, the
  four steps, the chart and table, method switching kept in the URL, the
  Timeout preset and Go flat, a server reprice on side change, worked
  examples, and shared links. It answers World's quote as a deployment with
  no World key does, as CI runs.
- [`e2e/neutralize-drawer.spec.ts`](../e2e/neutralize-drawer.spec.ts) checks
  that the ticket's "Flat" preset prices a cut to 0x.
