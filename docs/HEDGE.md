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
6. **Event risk** (left column, under the scenario table): the same
   release kind measured in the past. These are the worst moves against the
   position from 30 minutes before each past release to 60 after, beside quiet
   windows at the same clock time. The panel shows a histogram, the typical
   and worst move, how many past windows would have reached today's
   liquidation distance, and how many went beyond the model's 3σ. It sits
   beside the modeled liq odds through the release, the quiet-day odds and a
   countdown. On a wide screen, the space the taller column leaves lists each
   past window, newest first.
7. **What the method buys** (right column, under the plan): the cost as a
   share of the amount at risk, the 3σ worst case before and after, loss
   avoided per $1, and where the method starts beating holding (break-even
   move). For World covers it also shows the payout ratio, and the odds
   World prices against how often the contract would have paid in the past.
   For Neutralize methods it shows liq odds before → after and the upside
   kept at 1σ. "Basis risk, counted" gives the replay's count of releases
   that lost money held as is and still lost with the method. When this
   column is the shorter one, the replay is listed release by release (held,
   with, difference). Neither list adds height to the page.
8. **Replay** (full width): the method run through every past release of the
   kind at today's size, leverage, margin and cost. It shows a per-release P&L
   chart and the running total, held vs with. Its metrics table lists sample
   size, total and average P&L, the hit rate, payouts, liquidations, worst
   release, max drawdown, cost per release and net effect.
9. **Risk intelligence** (below the calculator):
   - a banner: the band of the liq odds through the next release, the
     countdown, how many releases move the market in the next 7 days, and
     the modeled 1σ/3σ move.
   - **ranked actions**: Timeout to the suggested target, Go flat, Shield
     (when there is idle cross margin), and the World cover. They are ranked
     by 3σ loss avoided per $1, with size, cost and one line of why. Each
     opens in the calculator.
   - **cross-market read**: a correlation matrix of hourly log returns
     across the base market and Phoenix's main perps (SOL, BTC, ETH, XRP,
     HYPE, BNB, GOLD, as listed). It also gives each market's beta to the
     base, the minimum-variance hedge size for the position's notional
     (notional × cov ÷ var) and the share of variance it removes (ρ²). No
     size is suggested under 25%. 30-day realized vol and the last 24 hours
     with a z-score are listed too. The source and window are printed under
     the matrix.
10. **Check it**: links to receipts, accuracy, the on-chain record,
    [TRADE.md](TRADE.md) and [TIMEOUT.md](TIMEOUT.md).

### Where the past numbers come from

| Figure | Source | Window |
|---|---|---|
| Past release moves (event risk, replay) | The backtest's committed windows, [`docs/calibration/backtest-windows.csv`](calibration/backtest-windows.csv): Binance spot 1-minute, or Phoenix marks where they cover more releases | T−30 to T+60 minutes per release, Feb 2023 to the backtest's `dataThrough`; quiet windows at the same clock time |
| Whether a Decision hedge would have paid | The Fed's own record of rate changes ([federalreserve.gov, open market](https://www.federalreserve.gov/monetarypolicy/openmarket.htm)), in [`lib/hedge/fed.ts`](../lib/hedge/fed.ts) | Fed decisions 2023 to the record's last update |
| Whether an Hourly floor would have paid | The same window's close against its open | T−30 to T+60 |
| Correlations, betas, hedge sizes, vol | Phoenix mark price, 1-hour closes (`/v1/candles_v2`) | Last 30 days, each pair on the hours both markets share |
| Liq odds, σ, 3σ | Brace's model ([MODEL.md](MODEL.md)), labelled "Modeled" | The release window |

The page reads the windows from
[`lib/hedge/release-moves.json`](../lib/hedge/release-moves.json), a compact
copy (moves relative to each window's open, 0.1 bp) generated by
`pnpm release-moves` from the CSV. A unit test fails when it drifts from the
CSV.

**Limits of the replay.** Today's World price and payout are applied to every
past release, and World did not list them then. A Decision hedge is replayed
only through Fed decisions. On other releases it shows the position held, and
says so. With no live quote, a cover replays as held. A position is counted
as liquidated when the window's worst price reached today's liquidation
distance, and otherwise marked at the window's close. A Timeout cut replays in
place for the whole window. The replay shows how this exact play would have
fared, not what the next release will do. The cross-market hedge is measured
on ordinary hours. A release jump can move two markets unevenly, so the page
says it is not a release hedge and is not a Brace play.

## Your positions, then a sample

The page has two sections, one above the other.

- **Your positions** (`#yours`): with a saved book (the `brace_book` cookie
  set when a wallet connects) or `?a=<address>`, Brace's server reads that
  book's open Phoenix positions live on each page load. It lists each one
  with notional, liquidation price, the next release that moves it, its liq
  odds through it, and the odds after the suggested cut. **Hedge** and
  **Neutralize** open the calculator on that position (`?pos=`). The
  calculator opens on the first position by default, labelled "your
  position, live", and its actions are real: the World buy or the Neutralize
  ticket, simulated on the server and signed in the wallet that owns the
  book. A linked book that is not the connected wallet is read-only. With no
  book, the section offers to connect a wallet or read any address. With a
  book that has no open positions, it says so and links to the terminal.
  When Phoenix does not answer, it says that too.
- **Try it on a sample** (`#sample`): the calculator on a sample position on
  the live Phoenix market. It opens here when there is no book, or when the
  URL asks for one (`sym`, `side`, `lev`, `margin`). A sample is an isolated
  position opened at the mark, with as much again idle in cross for Shield.
  It is labelled "Sample" and carries `demo: true`, so it can never be signed.
  Its market, side, leverage and margin come from the URL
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
- [`app/hedge/history.test.ts`](../app/hedge/history.test.ts) checks the
  window P&L (a touch of the liquidation distance loses the margin), the
  event-risk counts, medians and histogram, and the replay of each method
  (Timeout, Shield, Hedge against the Fed's actual decisions, Floor on the
  window's close, a missing quote, a non-Fed release). It also checks max
  drawdown, the break-even move and the ranked actions.
- [`lib/hedge/stats.test.ts`](../lib/hedge/stats.test.ts) checks mean,
  sample stdev, covariance, correlation, beta, the minimum-variance hedge
  ratio (the residual keeps exactly 1 − ρ² of the variance), quantiles,
  histograms, the 24-hour z-score and return alignment. The cross-market
  read is checked on a scaled copy (β 2, hedge 0.5, cut 100%), on a gappy
  market aligned pairwise, and below the minimum shared hours.
- [`lib/hedge/moves.test.ts`](../lib/hedge/moves.test.ts) checks that
  `release-moves.json` matches the backtest CSV byte for byte, and one
  window by hand. It maps every replayed FOMC meeting to the Fed's recorded
  change, and every World bracket label to whether that change lands in it.
- [`lib/trade/sample.test.ts`](../lib/trade/sample.test.ts) checks URL
  parsing and caps, the sample's size and margin, and that it is a demo seed
  that no wallet owns.
- [`e2e/hedge.spec.ts`](../e2e/hedge.spec.ts) covers:
  - the labelled sample, the four steps, the chart and table, method
    switching kept in the URL, the Timeout preset and Go flat, a server
    reprice on side change, worked examples and shared links;
  - "Your positions" with no wallet, and with a connected wallet that has no
    Phoenix account;
  - the event-risk, efficiency, replay and risk-intelligence panels, where
    the cross-market read is either drawn or says Phoenix has not answered,
    and a ranked action opens in the calculator;
  - with `E2E_REAL_BOOK=<address>`, a real book read-only: its positions
    listed and the calculator opening on one.

  It answers World's quote as a deployment with no World key does, as CI
  runs.
- [`e2e/neutralize-drawer.spec.ts`](../e2e/neutralize-drawer.spec.ts) checks
  that the ticket's "Flat" preset prices a cut to 0x.

The charts (`DistributionChart`, `EventPnlChart`, `CorrelationMatrix`) are
shared in [`app/_components/charts/`](../app/_components/charts/) for other
pages to reuse.
