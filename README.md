<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/brand/logo-dark.png">
  <img alt="Brace Markets" src="public/brand/logo-light.png" height="40">
</picture>

# Brace Markets

**Stay leveraged. Hedge all the news.** Brace is the event-risk desk for leveraged
traders on Solana. Before the Fed, CPI
or a jobs report, Brace shows each [Phoenix](https://phoenix.trade) perp
position the modeled odds that it is liquidated before the release is over,
how much of that the release itself adds, and what the crowd prices. Then it lets the trader take that risk off in one ticket: cut
leverage for the window, add margin, or hedge on [World](https://world.xyz)'s
prediction markets. Every transaction is signed in the trader's own wallet.

[![Live](https://img.shields.io/badge/live-bracemarkets.com-22d3ee)](https://bracemarkets.com)
[![Checks](https://img.shields.io/badge/checks-pnpm%20verify%2C%20local-2ea44f)](#testing-proof)
[![Solana](https://img.shields.io/badge/Solana-mainnet%20trades%20%C2%B7%20devnet%20program-9945FF)](#mainnet-proof)
[![Phoenix](https://img.shields.io/badge/perps-Phoenix-f97316)](https://phoenix.trade)
[![World](https://img.shields.io/badge/prediction%20markets-World-a78bfa)](https://world.xyz)
[![llms.txt](https://img.shields.io/badge/agents-llms.txt-111)](llms.txt)

**[Live app](https://bracemarkets.com)** ·
**[Judge it in two minutes](#judge-it-in-two-minutes)** ·
**[Mainnet proof](#mainnet-proof)** ·
[On-chain proof](docs/ONCHAIN.md) ·
[Public API](docs/API.md) ([OpenAPI](docs/openapi.json)) ·
[`llms.txt`](llms.txt) ·
[Judge manifest](docs/judge.json) ·
[Self-review](docs/JUDGE-REVIEW.md)

> **Built during the hackathon.** Brace is a new project, not an extension of
> an earlier one: the repository's first commit is Dec 3, 2026, and over 430
> commits followed by Dec 8. It is a Solana Foundation
> [Perps & Prediction Markets](https://hackathons.solana.com/hackathons/perps-and-prediction-markets)
> entry. Open-source components it builds on: Next.js and React, `@solana/kit`,
> Phoenix's Rise SDK (TypeScript and the `phoenix-rise` crate), Pinocchio,
> Privy, the Anthropic SDK and lightweight-charts (full list in
> [`package.json`](package.json) and
> [`programs/timeout/Cargo.toml`](programs/timeout/Cargo.toml)).
> The live app is [bracemarkets.com](https://bracemarkets.com), deployed from
> this repository's `main`. Checks run locally before every push
> (`pnpm verify`); the GitHub Actions workflows run only by hand.

## Contents

- [For judges, in one table](#for-judges-in-one-table)
- [Mainnet proof](#mainnet-proof)
- [The problem](#the-problem)
- [Who it is for](#who-it-is-for)
- [What it does](#what-it-does)
- [Judge it in two minutes](#judge-it-in-two-minutes)
- [Architecture](#architecture)
- [Integrations: Phoenix, World, wallets and odds data](#integrations)
- [The model: liq odds](#the-model-liq-odds)
- [On-chain proof](#on-chain-proof)
- [Testing proof](#testing-proof)
- [Security](#security)
- [For agents](#for-agents)
- [Why it matters](#why-it-matters) · [Business model](#business-model) · [Roadmap](#roadmap) · [Limitations](#limitations)
- [People who said this should exist](#people-who-said-this-should-exist)
- [Repository map](#repository-map) · [Run it locally](#run-it-locally) · [Pages](#pages) · [Docs](#docs) · [License](#license)

## For judges, in one table

| Question | Answer | Check it |
|---|---|---|
| What is it? | Liquidation odds for every open perp position through every scheduled release, plus a one-ticket way to cut, shield or hedge that risk | [Live app](https://bracemarkets.com) |
| Who is it for? | Active Phoenix traders who hold 10x+ through macro prints, then wallets and venues that embed the number | [Who it is for](#who-it-is-for) |
| Does it work end to end? | Reading and quoting, yes, on live mainnet data: 115 Phoenix markets, World's live rounds and Fed market, every Phoenix trader read from chain. Writing, yes: on Dec 8 the founder's own wallets sent 8 real transactions through Brace on mainnet (Phoenix activation, deposits and two SOL longs; two World buys), all confirmed. Small test trades, no outside user yet | [Two-minute path](#judge-it-in-two-minutes), [Mainnet proof](#mainnet-proof) |
| Why Solana? | Perps (Phoenix) and prediction markets (World) settle on the same chain and in the same wallet, so a hedge can sit next to the position it protects. Brace reads Phoenix's on-chain trader index, and its own program CPIs Phoenix's delegated orders (run on devnet against a stand-in venue, and against Phoenix's real binary on a local validator) | [Integrations](#integrations) |
| What is on chain? | Mainnet: 8 user-signed transactions Brace built and relayed on Dec 8 (6 Phoenix, 2 World). Devnet: the Timeout program, deployed and upgraded; 21 transactions, including two full sign-once plays. Quote commitments by memo on mainnet are scheduled; none landed yet | [docs/ONCHAIN.md](docs/ONCHAIN.md) |
| Is the number any good? | Backtested on every CPI, jobs and Fed release since Jan 2023 (124) across 39 markets on Binance spot: 489 touches against 387 expected (ratio 1.26, 95% interval 0.96–1.62); 1.68 (1.09–2.37) on the 61 releases before Dec 2024 that no fit saw, so it ran low out of sample, and Fed windows run 3.1×. On Phoenix marks, 33 releases on 14 markets: 49 against 57.0. PCE, GDP and PPI are scored apart. Run Dec 8, 2026. The first live receipt (Dec 4 jobs report): 626 positions, 1 touched against 0.4 expected | [docs/BACKTEST.md](docs/BACKTEST.md) |
| How well is it built? | 884 unit tests, 140 Playwright runs, Rust program tests including Phoenix's real mainnet binary (run locally), all checked locally before every push (`pnpm verify`) | [Testing proof](#testing-proof) |
| What is not done? | No outside user has traded through Brace yet (the 8 mainnet transactions are the founder's tests), Timeout not on mainnet, first memo commitment pending, alerts not switched on in production, the Blink not registered with Dialect, no video. And Phoenix traders hold little leverage today (see [the problem](#what-phoenix-looks-like-today)) | [Limitations](#limitations) |

## Mainnet proof

On Dec 8, 2026 the founder used Brace on Solana mainnet with two of their own
wallets: small real-money test trades, not outside users. Brace built each
transaction, the wallet signed it, and Brace relayed it. All 8 succeeded on
chain, and each signature is in Brace's own relay record (`/stats` for Dec 8:
`phoenixOrders: 6`, `worldHedges: 2`).

| Time (UTC) | Wallet | Action | Size | Transaction |
|---|---|---|---|---|
| 16:05:12 | MetaMask | Phoenix: deposit | 1 USDC | [`AAQXmY…goPQ`](https://solscan.io/tx/AAQXmYuSsQMsftrWtGAF19xviub82sEG8owwLSc6xDK2rh7BkHcvQpGC1J4QmhSq1BuLo9z6PdyiMDL3p8MgoPQ) |
| 16:07:10 | MetaMask | Phoenix: deposit | 1 USDC | [`4b4sR8…aFpY`](https://solscan.io/tx/4b4sR8DhdWcUayenwSDqQoqt5nuBXSa791GZsRPQK5asUnpRujBUxHx1L8bMihFoKDsbxQfk2E6XjWxF4f1KaFpY) |
| 16:08:07 | MetaMask | World: buy YES on the Fed's "50+ bps increase" (`WXFEDTARGET-26DEC-I50`) | 1.533323 contracts for 0.02 USDC | [`2jmvS7…XNrx`](https://solscan.io/tx/2jmvS7VF8CV7mgmqpoNkNRYS43FnnWsJmfEhKM5Nz3sTHwAWxxnF6irMKj5G2uNyFriMRRRJeh5iS1U4CfuzXNrx) |
| 16:08:24 | MetaMask | Phoenix: market order, long SOL | 0.01 SOL at $58.81 | [`UU9aXM…gvCR`](https://solscan.io/tx/UU9aXMUiMDtGZ8ERuN58razppUwU9gfRuTiyHa8VEtd1Z9hYSjBqCHigwCgotKW6mVtruGUyJEwhWuewsj3gvCR) |
| 16:29:22 | Phantom | Phoenix: activate the trading account (Phoenix co-signs as onboarder) | none | [`4oaikD…sYSF`](https://solscan.io/tx/4oaikDNn7zmHhwkqV6pNQNhQsRyXgqZzMXaeKZqPM5nsVpM7NXemFu2UDJSD3LGp15ofnttPny55Gmb6gbZbsYSF) |
| 16:31:19 | Phantom | Phoenix: deposit | 5 USDC | [`4DKirg…rkBu`](https://solscan.io/tx/4DKirg9PoV8QLWXgi1R95KjvjLnqAVnrXMEgUavVqeyst4mLxDDUJVchQ5Ro16RBx15ACMkDJpcc96AQkwyXrkBu) |
| 17:22:12 | Phantom | World: buy YES on the Fed's "50+ bps increase" | 5.365296 contracts for 0.07 USDC | [`3LCaTG…j47w`](https://solscan.io/tx/3LCaTGJ3pppP9KDAdopxz6x2BcjUzRziwAn2RCDX6SxUKBo5bXoDoKyB5BMF7AYvRNz8xncg2JdUXihsoZUBj47w) |
| 17:22:59 | Phantom | Phoenix: market order, long SOL | 1.04 SOL at $59.21 ($61.58, about 12x the $5 deposit) | [`Wjrwfw…LDPV`](https://solscan.io/tx/WjrwfwzcStdki816qbZgEHg8HKcyg1KGfdKsrQdxvMBz37sPSD1oeTmXdJMi9X7quHqJbtXcDbB9PqvcCpTLDPV) |

Wallets: Phantom
[`BtuwY2…rCye`](https://solscan.io/account/BtuwY2G2cE29JvjsuHZXzTXHpRbCKrqQZ9ojULrArCye),
MetaMask (Solana)
[`EzsR7y…hBfA`](https://solscan.io/account/EzsR7yXitK1TBjAAH77jtdfxX3JJscYZx7CvPnaahBfA).
Both SOL longs were still open at 18:31 UTC. The same MetaMask wallet also
traded on Phoenix on Dec 4: a 0.09 SOL long at $67.04 on $1 of margin was
liquidated at $56 that night, a realized loss of $0.99. Brace started
recording relayed signatures on Dec 5, so it does not count those; they are
listed apart in [ONCHAIN.md](docs/ONCHAIN.md#7-user-trades-relayed-by-brace-mainnet).

How each was checked, on Dec 8: `getTransaction` on public mainnet RPC
(`err: null`, and the programs called: Phoenix Eternal
`EtrnLzgb…cjWih`, with Phoenix's USDC wrapper Ember for deposits; World buys
co-signed by World's Lander and routed through DFlow's swap program); each
fill and deposit matched in Phoenix's trade and collateral history; and each
signature found in Brace's relay record. The full table, with fees and what
Phantom added when it signed, is in
[docs/ONCHAIN.md](docs/ONCHAIN.md#7-user-trades-relayed-by-brace-mainnet).

## The problem

**Leveraged positions die around scheduled releases, and the trading screen
prices none of it.** A position shows a liquidation price. It does not show
the chance of getting there before Wednesday at 2:00 PM ET.

- **Liquidations bunch up around prints.** After hotter-than-expected CPI and
  PPI data, "crypto liquidations reached $948.22 million in 24 hours across
  177,440 traders, with long positions accounting for 90.6%, per CoinGlass"
  ([Decrypt, Oct 15 2026](https://decrypt.co/381044/bitcoin-whipsaws-crypto-liquidations-near-1-billion)).
  After a hawkish Fed hold, a drop below $70,000 "triggered over $511 million
  in liquidations across the market over the past 24 hours, according to
  CoinGlass data"
  ([Decrypt, Mar 19 2026](https://decrypt.co/361683/bitcoin-dips-under-70k-as-stocks-tumble-on-hawkish-fed-hold-whats-next)).
- **The losses are large and fall on retail.** On Hyperliquid, "forced
  liquidations impose a $344 million loss on front-end traders"
  ([Jia, Moallemi, Wang and Zeng, AFT 2026](https://drops.dagstuhl.de/storage/00lipics/lipics-vol395-aft2026/LIPIcs.AFT.2026.36/LIPIcs.AFT.2026.36.pdf)).
  Across crypto, CoinGlass put 2025's forced liquidations above $150 billion
  ([ForkLog](https://forklog.com/en/forced-liquidations-in-2025-surpass-150-billion/)).
- **A price stop is a blunt tool.** Phoenix's take-profit and stop-loss
  triggers "are evaluated against the market's mark price"
  ([Phoenix docs](https://docs.phoenix.trade/phoenix/matching-engine/take-profit-stop-loss)),
  so an ordinary wick fires them and a 1-second print jumps past them.
- **The hedge exists, but nobody sizes it to a position.** World lists the
  Fed decision and hourly Up/Down rounds as Solana tokens. As Galaxy Research
  put it about perps venues adding event contracts: "A trader long ETH perp
  going into a Fed meeting has historically had two choices: reduce the
  position or accept the binary exposure."
  ([Galaxy, Jun 9 2026](https://www.galaxy.com/insights/research/hyperliquid-hip-4-prediction-markets-polymarket-kalshi-analysis)).
  A trader who wants that third option today opens a second app, finds the
  right contract, sizes it by hand and remembers to unwind it.

**The gap in one line:** a position shows where it gets liquidated, and
nothing shows how likely that is through the next print, or what it costs to
change it.

### What Phoenix looks like today

Brace's own scan of every Phoenix trader says this risk is small on Phoenix
right now. Over the Fed's 90-minute window on Dec 9 (the window odds,
`withEvent`; the scan does not compute hold-through), 594 of the 597 open
positions carry under 1% liq odds, 2 sit between 1% and 5%, 1 between 5% and
10%, and none is above 10%; the model expects about $560 of $17.4M of open
interest to be liquidated in that window
([`/api/v1/venue/risk`](https://bracemarkets.com/api/v1/venue/risk),
scan of Dec 8, 09:42 UTC). Phoenix is young: 87 traders hold positions, and
89 of its 115 markets cap leverage at 10x or less.

The scan prices each position at its market's stored 30-day volatility
(SOL 70%, `config/models.ts`), not the live volatility the ticket uses (SOL
read 121% that morning), so on a fast day its odds read low.

So Brace's value on Phoenix today is at the moment of the trade. Priced at
live volatility, a new 20x SOL long carries 7.2% odds over that same window
(5.2% on a quiet day), and 60% held from now through the Fed; the ticket
shows both before it is opened (step 2 of the
[judge path](#judge-it-in-two-minutes)). The size of the problem comes
from the wider market above, where leverage is higher, and it arrives on
Phoenix as its leverage and open interest grow.

## Who it is for

| User | What they get | Status |
|---|---|---|
| **Active Phoenix perp trader** with a $1k–$50k account, often 10x or more, who holds through Fed, CPI and jobs prints | Liq odds on every position through every release, and a ticket that cuts, shields or hedges it, signed in their own wallet | Live |
| **Prediction-market trader** on World | Live SOL, BTC, ETH, HYPE and XRP Up/Down rounds and the Fed market, next to the perps each event moves | Live |
| **Wallets and venues** (Phantom, Solflare, Backpack, perps front ends) | The same number as an embed card, a Solana Action (Blink) and a public JSON API | Live, no partner integration yet |
| **AI agents** | `llms.txt`, an OpenAPI spec, a CORS-open read-only API, and Brace AI's read-only tools | Live |

## What it does

<table>
<tr>
<td width="50%"><a href="docs/screens/readme-trade-1440.jpg"><img src="docs/screens/readme-trade-1440.jpg" alt="Trade terminal for SOL with the Fed decision, liq odds by leverage, the crowd's odds and World's Up/Down rounds"></a></td>
<td width="50%"><a href="docs/screens/readme-neutralize-1440.jpg"><img src="docs/screens/readme-neutralize-1440.jpg" alt="Neutralize ticket for a live SOL position: Timeout, Shield, Hedge and Floor, with a live World hedge quote and odds before and after"></a></td>
</tr>
<tr>
<td><b>1. Liq odds on the trade ticket.</b> <code>/trade/SOL</code>: the next release, the odds a new position liquidates through it at 2x–25x, World's Fed market and the crowd's odds, and World's live SOL rounds.</td>
<td><b>2. Neutralize.</b> One ticket per position and release: Timeout, Shield, Hedge, Floor, each with odds before and after, cost and worst case. Hedge is a live World quote.</td>
</tr>
<tr>
<td><a href="docs/screens/readme-event-1440.jpg"><img src="docs/screens/readme-event-1440.jpg" alt="Fed decision event page with World's Fed brackets and a Hedge section"></a></td>
<td><a href="docs/screens/readme-predictions-1440.jpg"><img src="docs/screens/readme-predictions-1440.jpg" alt="Predictions page: World's live SOL rounds and World's markets by category first, then odds data from Jupiter, Polymarket and Hyperliquid"></a></td>
</tr>
<tr>
<td><b>3. Every release has a page.</b> <code>/e/fed-2026-12-09</code>: consensus, World's Fed brackets with a hedge you can buy, the Phoenix markets it moves and their odds.</td>
<td><b>4. World first, odds data second.</b> <code>/predictions</code>: World's rounds and its live markets by category, which you can trade, then Jupiter, Polymarket and Hyperliquid as "also priced on", labelled as data. <a href="docs/WORLD.md#world-first">World first</a></td>
</tr>
<tr>
<td><a href="docs/screens/readme-wallet-1440.jpg"><img src="docs/screens/readme-wallet-1440.jpg" alt="Read-only wallet view of a live Phoenix account with 14 positions"></a></td>
<td><a href="docs/screens/readme-calibration-1440.jpg"><img src="docs/screens/readme-calibration-1440.jpg" alt="Accuracy page: backtest of quoted against touched on past releases"></a></td>
</tr>
<tr>
<td><b>5. Any wallet, read-only.</b> <code>/w/&lt;address&gt;</code>: a live Phoenix account with equity, PnL, positions, histories and event risk. No sign-in needed.</td>
<td><b>6. Receipts and accuracy.</b> Quotes frozen before each release and scored after (the Dec 4 jobs report: 626 positions, 1 touched against 0.4 expected), and the backtest.</td>
</tr>
</table>

Also live: the **liquidation board** (`/board`, open interest at risk into
each release across all of Phoenix), **Brace AI** (an assistant that shows
each data read it runs, then answers with data cards built from those reads,
linked sources and follow-up questions; every number comes from a read-only
tool), an **embed card** for wallets and a
**Blink** (it renders in the Dialect inspector; wallets and X unfurl it once
the domain is registered with Dialect, not done yet). **Alerts** before a
release by web push, email or Telegram are built, but no channel is
configured in production yet (`/api/alerts/config`).

**Every World buy runs through one market view**, opened as a dialog from a
round, a Fed bracket or a hedge ticket, and shareable as a page
(`/world/sol-15m` is always the open 15-minute SOL round). It is laid out like
world.xyz's own market page: countdown, price to beat against the current
price, a live price line, past rounds, World's order book with the depth an
order would fill at, recent fills, rules, and a buy ticket with $5 / $50 /
$100 / Max presets. Next to it, a **Brace AI summary** reads the market
against the visitor's own Phoenix positions: their modeled liq odds through
the round and whether, and at what size, the market hedges them. Where
World's API stops (no live spot price, one level of book, no fee field), the
view says what it uses instead: [docs/WORLD.md](docs/WORLD.md#the-market-view).

## Judge it in two minutes

Checked on the live site, bracemarkets.com, on Dec 8 2026 at 09:50 UTC.
Numbers move with the market;
what to look for does not.

| # | Do this | What you should see |
|---|---|---|
| 1 | Open **[bracemarkets.com/trade/SOL](https://bracemarkets.com/trade/SOL)** | The next release that moves SOL (the Fed, Dec 9 at 19:00 UTC) with a countdown; a grid of liq odds for a new long and short at 2x, 5x, 10x, 20x and 25x; World's Fed brackets and the crowd's odds from Jupiter; and World's live 5-minute, 15-minute and 1-hour SOL rounds above the chart |
| 2 | In the order ticket on the right, drag **leverage to 20x** and type a **size of 100** (USD) | The card "Liq odds through Fed" appears: on Dec 8 it read **Severe, 60%** through the hold, "The release adds +2.0%" (7.2% in its 90-minute window against 5.2% quiet), the vol it used ("121% live vol (Phoenix 1-min EWMA) · model 2.1.0") and **Fix my odds** |
| 3 | Open **[a live Phoenix wallet](https://bracemarkets.com/w/J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH)** (`J7cQ…NbrH`, read-only) | Equity, a 7-day PnL chart, and 14 open positions, each with its odds through the next release that moves it. This account is all cross margin and under 1.4x, so its odds are low: it shows the read-only view, not a risky book |
| 4 | Open **[Neutralize on its SOL position](https://bracemarkets.com/w/J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH/n/SOL-0?e=fed-2026-12-09)** | Four plays with odds before and after. Hedge shows a live World quote ("Hedge: the Fed's decision is “50+ bps increase” for $9.93" on Dec 8), re-quoted every 5 seconds (it loads in the browser, after the page). At this low risk the ticket says holding is reasonable; step 2 shows what a 20x position looks like. **Connect wallet** is the only way to act |
| 5 | Open **[the Fed event page](https://bracemarkets.com/e/fed-2026-12-09)** | World's `WXFEDTARGET-26DEC` brackets with live prices (each opens its market view: book, depth, fills, a ticket and Brace AI's summary), the hedge for a long and for a short, and the 115 Phoenix markets it moves |
| 6 | Open **[the liquidation board](https://bracemarkets.com/board)** | Open interest by market, the next release, and modeled odds at 5x, 10x and 20x for longs and shorts |
| 7 | Open **[Accuracy](https://bracemarkets.com/calibration)** | The backtest: 228 releases on 43 markets, quoted against touched by bucket with 95% intervals and counts, baselines, out-of-sample periods and where the model is weak |
| 8 | Run `curl -s "https://bracemarkets.com/api/v1/odds?symbol=SOL&side=long&leverage=20" \| jq '{holdThrough, window, quiet, risk, inputs}'` | The same number as JSON, with every model input (`volSource: "realized"`, `modelVersion: "2.1.0"`) |

To sign anything you need a wallet. Buying on World needs a non-restricted
region (World's list, enforced on the server). No step above needs either.

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/architecture-dark.svg">
  <img alt="Brace system architecture: traders, agents, odds data and calendars feed a Next.js app on Vercel, which reads Phoenix, World and Solana RPC and runs the Timeout program on devnet" src="docs/diagrams/architecture.svg">
</picture>

Source: [`docs/diagrams/architecture.excalidraw`](docs/diagrams/architecture.excalidraw)
(open it at [excalidraw.com](https://excalidraw.com) to edit).

- **No keys held.** Reads are public. Every write is a transaction built and
  simulated on the server, then signed in the trader's wallet. The Timeout
  program is the only part that acts on its own, and only inside the bounds
  the trader signed.
- **No visitor waits on an upstream.** Pages render a cached shell in about
  50 ms, and data streams in from a stale-while-revalidate cache that every
  instance shares ([PERF.md](docs/PERF.md)).
- **One engine.** The trade ticket, the wallet view, the board, the receipts,
  the API, the Blink and Brace AI all call the same `lib/odds`.

### The data pipeline

```mermaid
flowchart TD
  subgraph Sources["Sources, all public"]
    direction LR
    PX["Phoenix REST and WebSocket<br/>markets · trader state · candles"]
    GTI["Phoenix Global Trader Index<br/>on chain, read by RPC"]
    WD["World API and<br/>price websocket"]
    CR["Jupiter · Polymarket<br/>Hyperliquid"]
    CAL["BLS · Fed · BEA<br/>calendars, earnings"]
  end
  subgraph Brace["Brace on Vercel"]
    direction LR
    VOL["EWMA vol<br/>lib/phoenix/vol.ts"]
    SLATE["Release slate<br/>lib/calendar"]
    CROWD["Crowd odds, labelled data<br/>lib/crowd"]
    ODDS(["Liq-odds engine<br/>lib/odds"])
    SCAN["Venue scan, receipts<br/>lib/receipts"]
    RELAY["World relay<br/>one socket to SSE"]
  end
  subgraph Out["Where it shows up"]
    direction LR
    UI["Pages"]
    API["/api/v1 JSON"]
    AI["Brace AI"]
    BL["Blink, embed"]
    MEMO["Solana memo<br/>hash of frozen quotes"]
  end
  PX --> VOL --> ODDS
  CAL --> SLATE --> ODDS
  CR --> CROWD --> ODDS
  GTI --> SCAN
  ODDS --> SCAN
  WD --> RELAY
  ODDS --> UI & API & AI & BL
  RELAY --> UI
  SCAN --> MEMO
```

### From a position to a hedge

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/risk-to-hedge-dark.svg">
  <img alt="User flow: connect or open a wallet, read Phoenix positions, find the next release, price liq odds, decide, choose Timeout, Shield, Hedge or Floor, sign in your own wallet, land on Solana, get a receipt" src="docs/diagrams/risk-to-hedge.svg">
</picture>

Source: [`docs/diagrams/risk-to-hedge.excalidraw`](docs/diagrams/risk-to-hedge.excalidraw).

### The trade and hedge sequence

```mermaid
sequenceDiagram
  autonumber
  actor T as Trader and wallet
  participant UI as Brace ticket
  participant API as Brace server
  participant PX as Phoenix
  participant W as World
  participant SOL as Solana
  T->>UI: Open Neutralize on a position
  UI->>API: Seed: account, market, live book, model
  API-->>UI: Odds now and after each play
  alt Timeout or Shield (Phoenix)
    UI->>API: POST /api/trade/build
    API->>PX: Rise SDK packet: reduce-only order or collateral transfer
    API->>SOL: simulateTransaction
    API-->>UI: Unsigned transaction and its simulation
    T->>UI: Sign in own wallet
    UI->>API: POST /api/trade/send
    API->>SOL: Send, rebroadcast until confirmed
    API-->>UI: Confirmed, with the Solscan link
  else Hedge or Floor (World)
    UI->>API: POST /api/world/quote, then /api/world/order
    API->>W: Re-quote for this wallet, region gate, slippage check
    W-->>API: Unsigned order transaction
    API-->>UI: Transaction and a 2-minute HMAC token
    T->>UI: Sign in own wallet
    UI->>API: POST /api/world/submit
    API->>API: Check token, exact bytes, ed25519 signature
    API->>W: Lander sendTransaction
    W->>SOL: Land
    UI->>API: GET /api/world/confirm, every second
    API-->>UI: Confirmed, with the Solscan link
  end
```

## Integrations

Brace is built on two Solana venues:

- **Phoenix** for perps.
- **World** ([world.xyz](https://world.xyz)) for event markets, Up/Down rounds
  and hedges.

Traders sign in by email through Privy, which creates an embedded Solana
wallet, or connect Phantom, Solflare or another Wallet Standard wallet
directly. Every transaction is signed in that wallet, through one signer path
(`signWithBrace`).

For the crowd's odds, Brace also reads data from other sources: Jupiter
Prediction Markets, Polymarket and Hyperliquid outcome markets, plus Jupiter
Perps positions read-only. That is data only, and nothing is bought there.
World is shown first wherever it lists the same question. Hedges are sized
from the Phoenix position's margin at risk and priced on World's own book.

The full map, with every file, function, failure path and proof, is
[docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

| Integration | What Brace uses, concretely | Code and docs |
|---|---|---|
| **Phoenix perps** (venue) | REST: `/v1/trader/state/{owner}`, `/v1/view/exchange/markets`, `/v1/markets/stats/latest`, `/v1/candles_v2/{symbol}`, `/v1/view/orderbook/{symbol}`, `/v1/view/exchange/keys`; the WebSocket for the live book and tape. Program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`. Orders, cancels, TP/SL, deposits, withdrawals and margin moves are built with the Rise SDK (`@ellipsis-labs/rise`), simulated on the exact bytes, then signed by the trader. Builder fees through Phoenix Flight are off unless `BRACE_BUILDER_AUTHORITY` is set | `lib/phoenix`, `lib/trade`, `lib/terminal`<br>[PHOENIX.md](docs/PHOENIX.md), [TRADE.md](docs/TRADE.md) |
| **Phoenix Global Trader Index** (on chain) | An on-chain red-black tree of every active trader, decoded in `discovery.ts`. Owners are resolved with `getMultipleAccounts` (32-byte `dataSlice` at offset 56). This is how the board and receipts cover the whole venue without a wallet list | `lib/receipts/discovery.ts`<br>[RECEIPTS.md](docs/RECEIPTS.md) |
| **Phoenix delegated orders** (on chain) | The trader's arm transaction creates a Phoenix permission (PDA `["permission", authority, delegate]`, bit 13 `POSITION_AUTHORITY`: trade, never withdraw). The Timeout program then CPIs `PlaceMarketOrderDelegated` to cut and restore. Tested against Phoenix's real mainnet binary. Devnet only | `programs/timeout`<br>[TIMEOUT.md](docs/TIMEOUT.md) |
| **World** (venue) | REST `api.world.xyz`: rounds `WX{ASSET}{5,15,60}M`, the Fed market `WXFEDTARGET-26DEC`, positions. The price websocket `wss://api.world.xyz/api/v1/ws` is relayed to browsers as SSE. Orders go through the quote API `/order` and Lander `sendTransaction`. Hedges pay in USDC and settle in CASH; rounds settle on the Chainlink 60-second average. The API key stays on the server, and every buy path is region-gated on the server | `lib/world`, `app/api/world`<br>[WORLD.md](docs/WORLD.md) |
| **Jupiter Prediction Markets** (odds data) | `api.jup.ag/prediction/v1` `/events/search` and `/events/{id}?includeMarkets=true`: the first odds-data source. It covers releases World does not list (CPI, jobs, PPI); where World lists the same question, World is shown first, and in the crowd strip World's line replaces it. It carries Polymarket's books on Solana. Also a wallet's prediction positions on My risk. Labelled as data, never bought | `lib/crowd/jupiter.ts`, `lib/venues/prediction.ts`<br>[DATA.md](docs/DATA.md) |
| **Polymarket, Hyperliquid** (odds data) | Polymarket Gamma and CLOB: odds when Jupiter does not answer, price ladders for the crowd's liq odds, and odds history for charts. Hyperliquid HIP-4 outcome markets (`/info` `outcomeMeta`, `allMids`): a further read on the same questions. Data only | `lib/crowd`<br>[DATA.md](docs/DATA.md) |
| **Jupiter Perps** (read-only) | A wallet's Jupiter Perps positions, priced by the same engine from Jupiter's own liquidation price | `lib/venues`<br>[DATA.md](docs/DATA.md) |
| **Solana memo** (on chain) | `brace:quotes:v1:<eventId>:<sha256>`: the hash of every frozen quote, sent before the release. The receipt page re-hashes the committed JSON in the browser and checks it against the chain | `lib/receipts/commit.ts`<br>[RECEIPTS.md](docs/RECEIPTS.md#committed-on-solana) |
| **Solana Actions (Blink)** | `/actions.json` and `/api/actions/odds`: a wallet's liq odds, a one-tap reduce-only cut, and a link to the World hedge ticket. Renders in the Dialect inspector. Wallets and X unfurl it after Dialect registration, which is not done yet | `app/api/actions`<br>[BLINKS.md](docs/BLINKS.md) |
| **Wallets** | Email sign-in through Privy, with an embedded Solana wallet created at first sign-in, and Phantom, Solflare, Backpack or any Wallet Standard wallet connected directly. Every signature goes through one signer path (`signWithBrace`) that names each failure: declined, wrong wallet, wrong network, no SOL, expired, locked. Brace asks the wallet to sign (`solana:signTransaction`) and relays the transaction itself; a wallet that only offers `solana:signAndSendTransaction` sends it directly. Brace never holds a key | `lib/wallet`, `lib/auth`<br>[WALLETS.md](docs/WALLETS.md), [INTEGRATIONS.md](docs/INTEGRATIONS.md#wallets-privy-phantom-solflare) |

### Connect a wallet

```mermaid
flowchart LR
  U["Trader"] --> M["Brace connect modal"]
  M -->|email, when a Privy app id is set| P["Privy: code by email"]
  P --> E["Embedded Solana wallet,<br/>created at first sign-in"]
  M -->|wallet| WS["Wallet Standard, connected directly<br/>Phantom · Solflare · Backpack"]
  E & WS --> S["signWithBrace(tx, { owner })<br/>lib/wallet/signer.ts"]
  S --> T["Every ticket: Phoenix, World, Timeout"]
```

### Trade a Phoenix perp, hedge on World

Both flows are in [the trade and hedge sequence](#the-trade-and-hedge-sequence)
above:

- **Phoenix.** `/api/trade/build` builds with the Rise SDK and simulates the
  exact bytes. The wallet signs. `/api/trade/send` checks that the signed
  transaction is the one Brace built (a build token; a wallet may add only a
  priority fee, Phantom's Lighthouse guard checks or a memo), the program allowlist
  and every signature, then sends and confirms.
- **World.** `/api/world/quote` and `/api/world/order` gate the region and
  re-quote for the wallet. The wallet signs. `/api/world/submit` checks
  Brace's two-minute token and the signature, then World's Lander lands it.

[INTEGRATIONS.md](docs/INTEGRATIONS.md#trade-a-phoenix-perp) has each step,
with its file.

### Neutralize: which venue each play uses

```mermaid
flowchart LR
  N["Neutralize ticket<br/>on a Phoenix position"] --> TO["Timeout<br/>reduce-only cut, then restore"] --> PX["Phoenix"]
  N --> SH["Shield<br/>cross → isolated margin"] --> PX
  N --> HE["Hedge<br/>Fed bracket that hurts the position"] --> W["World"]
  N --> FL["Floor<br/>release-hour Down round<br/>(Up for a short)"] --> W
  HE -.->|no World market for the release| MK["Fallback quote<br/>/api/markets/*"]
  FL -.->|asset has no World rounds| MK
```

On mainnet each Timeout leg is a Phoenix order the trader signs. The sign-once
Timeout program runs on devnet only.

**Why Solana.**

- **One wallet.** The position and its hedge are on the same chain, in the
  same wallet: a Phoenix perp and a World outcome token can both be bought
  minutes before a print.
- **Public trader data.** Phoenix's trader state and Global Trader Index are
  public on chain, so Brace prices every open position on the venue without
  any wallet list.
- **Bounded delegation.** Phoenix's delegated orders let a program trade on a
  trader's behalf within bounds the program enforces; that is how the Timeout
  program works.

## The model: liq odds

**Liq odds** = the modeled probability that the mark price **touches** a
position's liquidation level, three ways: through the whole hold (now to the
end of the next release's window, the headline), through the 90-minute
release window, and against the same window on a quiet day. A fourth number
is what the crowd's price ladders imply for the same level.

```mermaid
flowchart TD
  POS["Phoenix position<br/>side · notional · collateral · margin mode"] --> DIST["Liquidation distance d<br/>long: d = (E − MM) / (N × (1 − m))"]
  MARKS["Phoenix 1-minute and 15-minute marks"] --> VOL["Vol σ: EWMA, 3-day half-life, 30-day lookback<br/>config only when Phoenix has no data"]
  HIST["2026 releases on Phoenix marks"] --> JUMP["Release jump J, fitted per market and kind<br/>×1.3 for touches, floor at half the prior"]
  SLATE["Release slate: Fed · CPI · jobs · earnings"] --> WIN["Window T−30 to T+60<br/>hold: now to the end of the target window"]
  DIST --> W90["90-minute window<br/>closed-form first passage, Simpson over the jump<br/>Student-t(4) as a variance mixture"]
  VOL --> W90
  JUMP --> W90
  WIN --> W90
  DIST --> HOLD["Hold-through<br/>seeded Monte Carlo, 20,000 Brownian-bridge paths<br/>a jump at every release on the way"]
  VOL --> HOLD
  JUMP --> HOLD
  WIN --> HOLD
  LAD["Crowd price ladders<br/>Polymarket · Hyperliquid"] --> CROWD["Crowd-implied touch vol<br/>same barrier formula, shown only if the ladder traded 10k+"]
  DIST --> CROWD
  W90 --> OUT["holdThrough · window · quiet · releaseAdds<br/>crowd · disagreement above 2×<br/>safe leverage at 1% and 5%<br/>every input and modelVersion 2.1.0"]
  HOLD --> OUT
  CROWD --> OUT
  OUT --> BAND{"Risk band on holdThrough<br/>Low under 1% · Watch under 5%<br/>High under 25% · Severe above"}
```

**Acceptance case** (the brief's): a SOL long at 20x, isolated, maintenance
2%, sits **3.061%** from liquidation. Through a 90-minute print window at
70% vol and a 1.8% jump, the engine gives **9.69%** against **0.070%** on a
quiet day. An independent 400,000-path simulation gave 9.64% and 0.068%
([MODEL.md](docs/MODEL.md#4-acceptance-case-brief)).

### What is live and what is modeled

| Number | Live or modeled | Where it comes from |
|---|---|---|
| Positions, collateral, margin mode, Phoenix's own liquidation price | **Live** | Phoenix API, on-chain trader state |
| Mark, book, tape, funding, open interest | **Live** | Phoenix REST and WebSocket |
| World prices, rounds, Fed brackets, hedge quotes | **Live** | World API, relayed from World's websocket |
| The crowd's odds (Jupiter, Polymarket, Hyperliquid) | **Live data**, labelled "Odds data" | Each source's public API, with read time |
| Release dates and times | **Official** | BLS, Fed and BEA calendars; earnings dates from Phoenix's listings |
| **Liq odds** (hold, window, quiet) | **Modeled**, labelled "Modeled" | `lib/odds`, model 2.1.0, inputs shown next to every number and in every API answer |
| Volatility | **Estimated** from live marks | EWMA of Phoenix marks (`volSource: "realized"`); config fallback says `"config"` |
| Release jump sizes | **Fitted** on 2026 releases | `config/models.ts`; `jumpSource` says fitted, scaled, floor or prior |
| Hedge payout sizing, worst case (3σ) | **Modeled** | `lib/trade/plays.ts` ticket math |
| Backtest scores | **Historical replay**, never added to live counts | `pnpm backtest`, [BACKTEST.md](docs/BACKTEST.md) |

### Calibration

Every CPI, jobs and Fed release from January 2023 to December 4, 2026 was
replayed minute by minute on 39 Phoenix crypto markets' Binance spot pairs,
and since each listing on Phoenix's own mark for 14 markets; each quoted
level was checked against the real price path. PCE, GDP advance estimates
and PPI are scored apart. Intervals resample whole releases (cluster
bootstrap, 2,000 draws, fixed seed). Run on December 8, 2026, model 2.1.0:

| CPI, jobs and Fed | Releases | Quotes | Touched / expected | Ratio (95% interval) |
|---|---|---|---|---|
| Binance spot, release windows | 124 | 38,372 | 489 / 387.1 | **1.26** (0.96–1.62) |
| before Dec 2024, out of sample | 61 | 16,444 | 290 / 172.1 | 1.68 (1.09–2.37) |
| Fed only | 31 | 9,614 | 133 / 42.9 | 3.10 (1.91–4.61) |
| Binance spot, quiet windows | 122 | 37,734 | 174 / 86.1 | 2.02 (1.27–2.97) |
| Phoenix mark, release windows | 33 | 3,702 | 49 / 57.0 | **0.86** (0.47–1.32) |

What it shows: within noise on the headline releases in both sources, low
out of sample, and low on quiet hours. Fed windows touched 3.1× as often as
modeled, but so did their quiet controls at the same clock: relative to
that hour the release added what the model said, so the miss is the hour's
volatility, which a flat daily vol misses. The model beats the base rate and
its own no-jump quote on Brier, and ties a hindsight lookup table of each
market and leverage's touched share. `/calibration` shows each of these with
its interval and count, and a test checks every number on it against the
committed quotes.

The live record has begun: the Dec 4 jobs report froze 626 Phoenix
positions ($15.4M of open interest) 50 minutes before the print; the model
expected 0.4 touches and 1 happened (Brier 0.001,
[`/r/jobs-2026-12-04`](https://bracemarkets.com/r/jobs-2026-12-04)).
That snapshot predates the memo commitments, so nothing on chain fixes it
in time, and it was kept in a Vercel Blob store that was suspended on Dec 8
and can no longer be read: the receipt page no longer shows it. Details,
v1 → v2.1 and every caveat: [MODEL.md](docs/MODEL.md),
[BACKTEST.md](docs/BACKTEST.md). Reproduce offline:
`pnpm backtest --windows`.

[/proof](https://bracemarkets.com/proof#backtest) charts the same backtest
release by release: the running record of touched against expected, a metric
panel per price source, BTC, ETH and SOL at every release against their 20x
liquidation prices, market × release type, and the worst misses linked to
their candles. Market and event pages show each market's past release moves
against every leverage's liquidation level. All of it is cut from the
committed CSVs by `pnpm backtest:charts` and checked by a test
([BACKTEST.md, Charts](docs/BACKTEST.md#charts-proof-market-and-event-pages)).

## On-chain proof

Every action, signature and explorer link: **[docs/ONCHAIN.md](docs/ONCHAIN.md)**.
Each was read back from public RPC on Dec 8 2026.

Every action a user can take, tested end to end:
**[docs/ONCHAIN-PROOF.md](docs/ONCHAIN-PROOF.md)**. The Timeout actions and
the receipts memo go through the app's own routes on devnet: 19/19 checks
pass, with signatures, failure paths included. Every Phoenix action is built
and simulated on mainnet: 13/13 pass, and nothing is sent. Both runs date
from Dec 8 2026. Run them with `pnpm onchain:devnet` and
`pnpm onchain:phoenix-sim`.

| What | Network | Evidence | What it proves |
|---|---|---|---|
| Timeout program deployed, then upgraded by the same authority | devnet | Program [`tmoX8b…DG82`](https://explorer.solana.com/address/tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82?cluster=devnet); deploy [`4fbXa2…hnTP`](https://explorer.solana.com/tx/4fbXa2NRpzhi4WkN6gvDZyytiSTdLa4TmwBt5A4Z6dWc7TVUBRfP2VuS8tAKLyVJ53YA9ubfwR2H7oqDStnshnTP?cluster=devnet), upgrade [`2CGoAB…4Mcc`](https://explorer.solana.com/tx/2CGoABLaoRXgfzNLafYBBLJ7B4GdYQgJz25oCJZBHZtuWbY6bA1cQHcahUA5cbCRLoy24RseUzgDjTdSEXg64Mcc?cluster=devnet) | The program builds, deploys and upgrades on a public cluster |
| A trader arms a play with **one** signature | devnet | `Timeout.Arm` + `CreatePermission` + `SetPermission`: [`2HjGsT…B9P`](https://explorer.solana.com/tx/2HjGsTzyiUDW95M6HsE1nozuKSNtvSjyU6bYr9zhQFeuN42kS1RKFT1mRSxgKexTiXRAfdmP4sZKDznXYQPfpB9P?cluster=devnet) | Sign once, offline after |
| A keeper cuts, then restores, within the program's bounds | devnet | Cut [`XRedzs…AqdC`](https://explorer.solana.com/tx/XRedzsz9gyioBdNwgvtumCmyQP4f9US8tZiwYQo9th7Cpj6iyHkY9aRTM8MtTj9aGwPwJsJaJviA2E55revAqdC?cluster=devnet), restore [`61gCUu…ZdH`](https://explorer.solana.com/tx/61gCUuTYK4RuHRojayJr48ixEvWLpBtR9jWDpwJGtG2Dm3aL3SP1QuUfW7Ug4tnmMfvLnkRt1sJhHkg8PaW4yZdH?cluster=devnet), close [`3qrXKc…mX6b`](https://explorer.solana.com/tx/3qrXKcZJeKZzA2C4pAviuRpWMehVxU763zkEBSpb9N3QRSnd12hsGtH9EHUSC89Pu5ugK8jZ2HScYgSzQ84zmX6b?cluster=devnet) | Permissionless keepers; the trader trusts the program, not the keeper |
| A pre-signed, guarded reduce order on a durable nonce | devnet | `AdvanceNonce` + `Timeout.Guard` + order: [`5crDJC…HKmp`](https://explorer.solana.com/tx/5crDJCea28GmHQfAYga1w7H6sp5VYaVKLxkUcutJfRatJjDLT27DravBGhJamThfM8UWX28q3sfAVBZsrZCRHKmp?cluster=devnet) | The fallback that delegates nothing works |
| The same plan on Phoenix's **real mainnet binary** | local validator | `pnpm timeout:fork`: PASS 17/17, twice; 9 fork tests re-run Dec 8 | The CPI into Phoenix's real program works |
| Every Phoenix trader read from chain | mainnet, read-only | `curl -s https://bracemarkets.com/api/v1/venue/risk \| jq .coverage` → 139 traders, 597 positions, slot `478945095` (Dec 8, 09:42 UTC; scans earlier that day read 137–139 traders and 568–594 positions) | Venue-wide coverage with no wallet list |
| Frozen quotes committed by memo | mainnet | `curl -s https://bracemarkets.com/api/receipts/fed-2026-12-09/commitment?chain=1` (`{"commitment":null}` until one lands). The first scheduled, Dec 8 (trade balance), moves only FX markets and may commit an empty snapshot; the Fed on Dec 9 (committed 18:00–18:40 UTC) is the first with positions | **Pending**: no commitment has landed yet |
| User trades relayed by Brace | mainnet | 8 signatures on Dec 8: Phoenix activation, 3 deposits, 2 SOL longs; 2 World buys ([Mainnet proof](#mainnet-proof)); `/stats`: `phoenixOrders: 6`, `worldHedges: 2` | The order and buy paths work with real wallets and money. The founder's test trades, not outside users |

Phoenix is not deployed on devnet, so the devnet runs trade against a stub
venue ([`StbhWC…QLV6`](https://explorer.solana.com/address/StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6?cluster=devnet))
that takes Phoenix's instructions; the fork tests cover Phoenix's real
binary. The Timeout program is **not** on mainnet. Its mainnet plan, and
what only mainnet can prove, are in [TIMEOUT.md](docs/TIMEOUT.md#mainnet-test-plan).

## Testing proof

| Suite | Count | Command | In a CI workflow (run by hand since Dec 8) |
|---|---|---|---|
| Unit and integration (vitest) | **884 passed**, 11 skipped, 102 files | `pnpm test` | yes |
| Typecheck and lint (zero warnings) | whole repo | `pnpm typecheck && pnpm lint` | yes |
| Playwright end to end | **140** (70 tests × desktop and mobile) | `pnpm build && pnpm e2e` | yes, split across 4 parallel jobs ([ci.yml](.github/workflows/ci.yml)) |
| Timeout program (Rust) | fmt, clippy `-D warnings` (Timeout and the stub venue), 15 unit and property tests, golden encoder tests; the SBPF v3 build runs locally | `SKIP_FORK=1 pnpm timeout:test` | yes, on changes to the programs ([timeout-program.yml](.github/workflows/timeout-program.yml)); 6 runs since Dec 3, green on Dec 8 ([run](https://github.com/Adityaakr/brace/actions/runs/48032825228)) |
| Timeout fork tests on Phoenix's mainnet binary | 9 tests (arm 24,922 CU · cut 61,647 · restore 58,409) | `pnpm timeout:test` | no: needs network |
| Mainnet-fork rehearsal | PASS 17/17, twice | `pnpm timeout:fork` | no |
| Benchmarks | odds engine, parsers, receipts loop, World relay, alert fan-out | `pnpm bench` | no |

Counts are from runs on Dec 8 2026. Since Dec 8 every push to `main` is
checked locally first with `pnpm verify` (typecheck, lint, unit tests, a
production build and the full Playwright suite); the CI workflows run only by
hand: [Actions](https://github.com/Adityaakr/brace/actions).

**Performance**, measured on the live deploy on Dec 8 2026
([PERF.md](docs/PERF.md#10x-no-visitor-waits-on-an-upstream-shared-caches-across-instances--brace-frontend-10x)):

| Route | TTFB | LCP, desktop / throttled phone | CLS, desktop / phone |
|---|---|---|---|
| `/` | 70 ms | 244 / 1564 ms | 0.000 / 0.001 |
| `/app` | 70 ms | 236 / 1548 ms | 0.001 / 0.000 |
| `/trade/SOL` | 51 ms | 740 / 1920 ms | 0.001 / 0.001 |
| `/predictions` | 47 ms | 236 / 1608 ms | 0.001 / 0.000 |

The odds engine prices one position through one release in **0.14 ms**
(closed form, error under 1e-5 against a 16× finer grid).

## Security

The Timeout program and the code around it had an **internal** security
review on Dec 8 2026: [docs/SECURITY.md](docs/SECURITY.md). It is **not** an
external audit; no third party has audited Brace.

- **Reviewed:** every Timeout instruction, the devnet stub venue, the client
  and keeper that build Timeout's instructions, and the server paths that sign
  or hold a secret.
- **Fixed, each with a test that failed before the fix:**
  - A keeper holding the attester key no longer co-signs odds or outcome
    legs unless a policy approves them (Medium).
  - Sending lamports to a play's address can no longer block arming (Low).
  - A crank refuses any delegate that is not the play's own PDA (Low).
  - A keeper's dry run no longer gives the RPC a signed transaction it
    could broadcast (Low).
- **Re-reviewed:** a separate reviewer read the fix code twice, before and
  after its first points were handled, and found no bug or bypass; what it
  raised is handled or accepted, as the doc lists.
- **Accepted, with reasons in the doc:** wide default price bounds with
  permissionless keepers, and a single-key upgrade authority on devnet, to be
  a multisig before mainnet.
- **Deployed on devnet:** on Dec 8 2026 (12:59 UTC) the devnet program was
  upgraded to the fixed code, and the deployed bytes match the build. Against
  it, the review's proofs of concept passed 15 of 15 (`pnpm onchain:audit`)
  and the end-to-end harness 19 of 19 (`pnpm onchain:devnet`). The program
  is not on mainnet.

## For agents

Brace is built to be read by agents as well as people.

| Surface | Where | What it is |
|---|---|---|
| `llms.txt` | [`/llms.txt`](https://bracemarkets.com/llms.txt), [repo](llms.txt) | The map: what Brace is, every doc and endpoint, in [llmstxt.org](https://llmstxt.org) format |
| `llms-full.txt` | [`/llms-full.txt`](https://bracemarkets.com/llms-full.txt), [repo](llms-full.txt) | The README, model, API, World, on-chain proof and judge review in one file |
| Judge manifest | [`/.well-known/brace.json`](https://bracemarkets.com/.well-known/brace.json), [repo](docs/judge.json) | Every claim with its evidence links and a command to check it |
| OpenAPI 3.1 | [`/openapi.json`](https://bracemarkets.com/openapi.json), [repo](docs/openapi.json) | The public read-only API, machine-readable |
| `AGENTS.md` | [`/AGENTS.md`](https://bracemarkets.com/AGENTS.md), [repo](AGENTS.md) | How to work in this repository: commands, layout, rules |
| Every doc | [`/README.md`](https://bracemarkets.com/README.md), [`/docs/MODEL.md`](https://bracemarkets.com/docs/MODEL.md) and every other file in [`docs/`](docs) at the same path | The README and each doc as Markdown, built from the deployed commit with every link made absolute, so they read in full while the repository is private |
| Brace AI | the **Ask AI** button | Claude with eight read-only tools over Brace's live data. Each answer shows the reads it ran, with timings and results, then data cards, linked sources and follow-ups. It cannot trade ([AI.md](docs/AI.md)) |

The public API is read-only, keyless and CORS-open (`Access-Control-Allow-Origin: *`):

```bash
# liq odds for a hypothetical 20x SOL long through the next release that moves SOL
curl -s "https://bracemarkets.com/api/v1/odds?symbol=SOL&side=long&leverage=20" \
  | jq '{event: .event.id, holdThrough, window, quiet, risk: .risk.label, vol: .inputs.volSource}'
# → {"event":"fed-2026-12-09","holdThrough":0.6035,"window":0.0712849,"quiet":0.0515335253,"risk":"Severe","vol":"realized"}  (Dec 8, 09:48 UTC)

# a wallet's Phoenix positions and odds through every release it is exposed to
curl -s "https://bracemarkets.com/api/v1/wallet/J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH" \
  | jq '{positions: (.positions | length), events: [.events[].id]}'
# → {"positions":14,"events":["fed-2026-12-09","cpi-2026-12-10","earnings-mu-2026-12-17"]}

# every Phoenix market with its next release and odds at 5x, 10x, 20x and max
curl -s "https://bracemarkets.com/api/v1/markets" | jq '.count'
# → 115

# the upcoming release slate
curl -s "https://bracemarkets.com/api/v1/events" | jq '[.events[:3][] | {id, kind, releaseAt}]'
# → [{"id":"fed-2026-12-09","kind":"fomc","releaseAt":"2026-12-09T19:00:00.000Z"},{"id":"earnings-avgo-2026-12-09",…},{"id":"cpi-2026-12-10",…}]
```

Every endpoint, parameter and field: [docs/API.md](docs/API.md).

## Why it matters

- **For traders:** the moment a leveraged position is most likely to die is
  on a calendar. Brace turns that calendar into a number per position, and
  the number into an action that costs cents (a Timeout cut is a Phoenix
  taker fee) or a premium the trader can see before signing (a World hedge).
- **For Solana:** it joins the two things this hackathon is about. Perps
  traders get a reason to hold prediction-market tokens, and prediction
  markets get a buyer who is hedging, not betting.
- **For venues and wallets:** fewer surprise liquidations is better
  retention. The same number ships as an API, an embed card and a Blink, so
  a wallet can show it in its perps tab without building a model.
- **For trust:** the quotes are frozen and committed on chain before each
  release and scored in public after, so the number has to earn its keep.

## Business model

These are plans; nothing here earns revenue today.

| Stream | How | What exists |
|---|---|---|
| Fee on hedges | A platform fee on World orders placed from Brace | World's order API takes a fee account (`WORLD_FEE_ACCOUNT`, `WORLD_FEE_SCALE`); off unless set |
| Builder fee on protective orders | A few basis points on Timeout and Shield orders | Priced into the ticket's cost line (`builderFeeBps` in `lib/trade/plays.ts`) |
| Licensing the engine | API, embed and Blink for wallets and perps front ends | The public API, embed and Blink are live; no partner yet |

## Roadmap

From the in-app changelog (`app/_lib/changelog.ts`, the landing's "What's
live, what's next"), which links each live item to the commit that shipped it.
As of Dec 8: 38 lines live since Dec 3, each with its commit; four next,
three later.

| When | What |
|---|---|
| Dec 9–10 | Wallet sign-in (Solflare and Phantom first); quotes committed on Solana before the Fed, the first with positions, and a receipt after every high-impact release ([JUDGING-WEEK.md](docs/JUDGING-WEEK.md)); the Blink registered with Dialect so wallets render it |
| After judging | Timeout on mainnet: sign once, a keeper cuts and restores; World sports positions with a one-tap cash out; a wallet embed pilot inside a perps tab |
| Later | Odds on other Solana perps venues (Jupiter Perps is already priced, read-only); cross-margin correlation, so a correlated book is priced as one |

## Limitations

Stated plainly, so nobody has to find them.

- **No outside user has traded through Brace yet.** The 8 mainnet
  transactions Brace relayed (Dec 8: 6 Phoenix, 2 World) are the founder's
  own small test trades ([Mainnet proof](#mainnet-proof)).
- **Timeout's sign-once program is on devnet only.** On mainnet today each
  Timeout leg is a Phoenix order the trader signs when it is due.
- **No memo commitment has landed yet.** The first is scheduled for Dec 8
  (trade balance, which may commit an empty snapshot); the Fed on Dec 9 is the
  first with positions.
- **Alerts are off in production.** The web push, email and Telegram senders
  are built and tested, but no channel is configured on the live deploy, so
  Timeout restore reminders cannot be delivered there yet.
- **The Blink is not registered with Dialect**, so wallets and X do not
  unfurl Brace links yet; it renders in the Dialect inspector.
- **Liq odds are modeled.** One price moves at a time, so a cross book with
  correlated positions is riskier than shown (and labelled so). Funding and
  the liquidation fee are ignored over 90 minutes. Quiet windows run hotter
  than the model.
- **The backtest is a backtest.** Prints are clustered: one release is one
  draw for every position. Out of sample (2023–24) the model ran low (1.68),
  and the stock, FX and commodity perps are mostly unscored.
- **World is region-gated.** Buying is refused from World's restricted
  regions, enforced on the server.
- **Usage is ours so far:** 2 wallets and 998 quotes in the seven days to
  Dec 8, 09:48 UTC ([`/stats`](https://bracemarkets.com/stats)), with
  one wallet a day and 608 quotes on Dec 5–6 (quotes include keyless API
  calls). Treat it as testing, not traction.
- **Phoenix traders hold little leverage today.** Over the Fed's 90-minute
  window, 594 of 597 open Phoenix positions carry under 1% liq odds
  ([above](#what-phoenix-looks-like-today)).

## People who said this should exist

Each quote was checked word for word against its source on Dec 8 2026. None
of them is about Brace, and none endorses it. Requests for Startups entries
are the Foundation's write-ups of each speaker's request, not transcripts.

| Who | What they said | Source |
|---|---|---|
| Solana Foundation | Perpetuals: "…margin and risk engines, liquidations and keepers…"; Infrastructure: "…risk dashboards…" | [Perps & Prediction Markets hackathon brief](https://hackathons.solana.com/hackathons/perps-and-prediction-markets), Dec 2026 |
| Solana Foundation | "We also welcome teams building complementary infrastructure and products to perps: frontend integrations, vaults, structured products, aggregators, advanced trading interfaces…" | [Build Fully Onchain Perps on Solana](https://solana.com/news/build-onchain-perps), Jun 1 2026 ([source](https://github.com/solana-foundation/solana-com/blob/main/apps/media/content/posts/build-onchain-perps.mdx)) |
| Solana Foundation, on Toly's request | "…grow Solana's share of perpetual trading and keep expanding across other markets." | [Request for Startups: Perps and onchain trading](https://solana.com/request-for-startups#perps-and-onchain-trading), Nov 9 2026 ([source](https://github.com/solana-foundation/solana-com/blob/main/apps/web/public/request-for-startups.md)) |
| Solana Foundation, on Kyle Samani's request | "Fans managing many positions have a specific workflow that a general trading screen does not fully serve." | [Request for Startups: Game-day mode for prediction markets](https://solana.com/request-for-startups#prediction-markets), Nov 9 2026 |
| Will Owens, Galaxy Research | "A trader long ETH perp going into a Fed meeting has historically had two choices: reduce the position or accept the binary exposure. HIP-4 introduces a third option which is to buy a YES or NO contract on the event itself in the same margin account." | [The Race to Trade Everything](https://www.galaxy.com/insights/research/hyperliquid-hip-4-prediction-markets-polymarket-kalshi-analysis), Jun 9 2026 |
| Will Owens, Galaxy Research | "Even if a trader's long-run thesis or hedge is directionally correct, coordinated squeezes can trigger forced liquidations before the hedged event occurs." | [The Shape of Prediction Markets to Come](https://www.galaxy.com/insights/research/prediction-markets-leverage-ai-agents-defi), Jan 19 2026 |
| Vitalik Buterin (X post, via Decrypt), on prediction markets in general | "…we should try harder to push them into a totally different use case: hedging, in a very generalized sense…" | [Decrypt](https://decrypt.co/358165/vitalik-buterin-hedging-on-prediction-markets-could-replace-fiat-currency), Feb 16 2026 |
| Drift, a Solana perps DEX (2024) | "Create hedged positions by going long on a prediction market while simultaneously shorting Bitcoin." | [Introducing BET](https://web.archive.org/web/20240829153611/https://www.drift.trade/updates/introducing-bet-the-first-capital-efficient-prediction-market-on-solana) (archived), Aug 19 2024 |
| Carlos Guzman, GSR (via Decrypt) | "[These levels of leverage] create the potential for a cascade dynamic. People take significant leverage that might seem individually rational," | [Are Perps and Leverage Creating Systemic Risk?](https://decrypt.co/344452/are-perps-leverage-creating-systemic-risk-crypto-markets), Oct 15 2025 |
| Jia, Moallemi, Wang and Zeng (Stanford, Columbia) | "Forced liquidations impose a $344 million loss on front-end traders, against which auto-deleveraging returns $118 million." | [Who Loses and Why? (AFT 2026)](https://drops.dagstuhl.de/storage/00lipics/lipics-vol395-aft2026/LIPIcs.AFT.2026.36/LIPIcs.AFT.2026.36.pdf) |
| Phoenix | "Always monitor your maintenance margin and account health to avoid liquidation." | [Risk Warning](https://docs.phoenix.trade/phoenix/margin-and-risk/risk-warning), Phoenix docs |
| Hyperliquid | "Outcomes bring non-linearity, dated contracts, and an alternative form of derivative trading that does not involve leverage or liquidations." | [HIP-4: Outcome markets](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets), Hyperliquid docs |
| CoinGlass (via PYMNTS, citing Bloomberg) | "…the largest liquidation event in crypto history…": more than $19 billion and 1.6 million traders after the Oct 10 2025 tariff news | [PYMNTS](https://www.pymnts.com/cryptocurrency/2025/tariffs-trigger-record-19-billion-in-crypto-liquidations/), Oct 12 2025 |

How each was read, and what was left out: [docs/PROOF-REFERENCES.md](docs/PROOF-REFERENCES.md).

## Repository map

| Path | Owns |
|---|---|
| `app/` | Next.js 16 App Router pages; shared shell in `app/_components/shell/` and `app/_components/SiteHeader.tsx`, tokens and components in `app/globals.css` |
| `lib/types.ts` | Shared domain types (Position, Market, Tier, EventDef, LiqOdds, Receipt) |
| `app/api/v1/` | Public read-only JSON API ([API.md](docs/API.md), [openapi.json](docs/openapi.json)) |
| `app/api/world/`, `app/api/trade/`, `app/api/timeout/` | World quote, order, submit and confirm; Phoenix build and send; Timeout arm and plays |
| `app/api/actions/`, `app/actions.json` | The Solana Action (Blink) ([BLINKS.md](docs/BLINKS.md)) |
| `app/api/ai/chat/`, `lib/ai/` | Brace AI: read-only tools, the Claude tool loop, limits ([AI.md](docs/AI.md)) |
| `lib/odds/` | The liq-odds engine: liquidation distance, touch probability, hold Monte Carlo, solvers ([MODEL.md](docs/MODEL.md)) |
| `config/models.ts` | Model assumptions: vols, jump sizes, the window, `MODEL_VERSION` |
| `lib/phoenix/` | Typed Phoenix client: trader state, markets, tiers, candles, EWMA vol ([PHOENIX.md](docs/PHOENIX.md)) |
| `lib/world/` | World client, Up/Down rounds, the price relay, quotes, order tokens, Lander submit ([WORLD.md](docs/WORLD.md)) |
| `lib/crowd/`, `lib/calendar/`, `lib/events/`, `lib/reactions/`, `lib/venues/` | Odds data, the release calendar and slate, past reactions, other venues' positions ([DATA.md](docs/DATA.md)) |
| `lib/markets/` | The venue-agnostic odds engine (a dormant Kalshi ticket, off by default) and the region gate ([MARKETS.md](docs/MARKETS.md)) |
| `lib/receipts/` | Venue scan, snapshots, memo commitments, receipts and the tally ([RECEIPTS.md](docs/RECEIPTS.md)) |
| `lib/backtest/`, `scripts/backtest.mts`, `docs/calibration/` | The backtest since Jan 2023 and its committed dataset ([BACKTEST.md](docs/BACKTEST.md)) |
| `lib/trade/`, `lib/wallet/`, `lib/terminal/` | Neutralize plays, simulate-first transactions, the trade terminal ([TRADE.md](docs/TRADE.md)); sign-in, wallets and the one signer path ([WALLETS.md](docs/WALLETS.md)) |
| `lib/timeout/`, `programs/timeout/`, `programs/stub-venue/` | The Timeout program (Pinocchio, SBPF v3), its client and keeper, and the devnet Phoenix stand-in ([TIMEOUT.md](docs/TIMEOUT.md)) |
| `lib/alerts/` | Pre-release alerts by web push, email and Telegram ([MARKETS.md](docs/MARKETS.md#alerts)) |
| `lib/stats/`, `app/stats/internal/`, `app/api/admin/{stats,volume}/` | Internal stats: every order Brace builds that lands, verified on chain, with fills; first-party traffic, funnel and usage; the private dashboard, JSON and `pnpm stats` ([STATS.md](docs/STATS.md)) |
| `e2e/` | Playwright suites, desktop and mobile |
| `lib/agent/`, `llms.txt`, `docs/judge.json`, `docs/openapi.json` | The agent surface, copied into `public/` by `pnpm llms` |
| `docs/` | Everything above, plus design, brand, perf, the judge review, and screens of every page in `docs/screens/` |

## Run it locally

```bash
pnpm install
pnpm dev            # http://localhost:3000
```

No keys are needed. With no `.env` at all, every page renders from live
public data: Phoenix markets, trader state and candles; the BLS, Fed and BEA
calendars; and Jupiter, Polymarket and Hyperliquid odds. Keys only turn on
writes and outbound paths, and each shows its empty or "off" state without
one:

| Variable | Turns on |
|---|---|
| `WORLD_API_KEY` (server only) | World: the rounds cards, live prices, Hedge and Floor quotes. Without it the World cards are not rendered |
| `BRACE_ATTEST_SECRET` | Buying on World (residence check and order tokens) |
| `NEXT_PUBLIC_PRIVY_APP_ID` | Email sign-in with an embedded Solana wallet; without it the connect modal offers browser wallets only |
| `BRACE_AI_ENABLED`, `ANTHROPIC_API_KEY` | Brace AI |
| `BRACE_STORE=postgres` + `DATABASE_URL`, `CRON_SECRET`, `SOLANA_RPC_URL`, `BRACE_COMMIT_SECRET_KEY` | Receipts, the board and memo commitments: storage is Postgres on Railway ([RECEIPTS.md](docs/RECEIPTS.md#storage), [JUDGING-WEEK.md](docs/JUDGING-WEEK.md)) |
| `RESEND_API_KEY`, `TELEGRAM_BOT_TOKEN`, VAPID keys | Alerts |

The full list is in [`.env.example`](.env.example). Brace AI is off unless
`BRACE_AI_ENABLED` is set ([AI.md](docs/AI.md)).

### Sign-in (Privy)

Brace's connect modal offers email sign-in through
[Privy](https://www.privy.io) (a one-time code, then an embedded Solana
wallet created at first sign-in) and Phantom, Solflare, Backpack or any
Wallet Standard wallet, connected directly rather than through Privy. The SDK
loads only when someone opens the modal or already has a session, so
read-only pages never download it. Brace never holds keys and never needs
the Privy app secret. How signing works, the failure messages and the devnet
checks are in [WALLETS.md](docs/WALLETS.md).

1. Create an app at [dashboard.privy.io](https://dashboard.privy.io).
2. **Login methods:** Email on. Google, X and Solana wallet sign-in off (browser wallets connect without Privy).
3. **Wallets › Embedded wallets:** Solana on, created **on login for all users**. Ethereum off.
4. **Settings › Allowed origins:** your deploy's domains (for this repo, `https://bracemarkets.com` and `https://www.bracemarkets.com`), plus `http://localhost:3000` if you test email sign-in locally. On any other origin Privy's frame is blocked and email sign-in cannot finish.
5. Copy the **App ID** into `NEXT_PUBLIC_PRIVY_APP_ID` (`.env.local` locally; Vercel › Project › Environment Variables for deploys) and redeploy.

Without `NEXT_PUBLIC_PRIVY_APP_ID` the modal offers browser wallets only, so
local development can still sign.

### Commands

| Command | What it does |
|---|---|
| `pnpm check` | typecheck + lint + unit tests (the pre-push gate) |
| `pnpm test` | vitest unit tests |
| `pnpm build && pnpm e2e` | production build + Playwright (desktop and mobile) |
| `pnpm bench` | benchmarks: odds engine, parsers, receipts loop, World relay, alert fan-out |
| `pnpm backtest` | replay the engine on every CPI, jobs, Fed, PCE, GDP and PPI release since Jan 2023; `--windows` re-scores offline |
| `pnpm receipts quote <event-id>` | quote the live Phoenix book for a release; `snapshot`, `settle`, `tick`, `calibration` run the loop |
| `pnpm timeout:test` | the Timeout program: fmt, clippy, unit and property tests, SBF build, mainnet-binary fork tests |
| `pnpm timeout:fork` | the mainnet test plan on a local validator running Phoenix's mainnet binary |
| `pnpm world:mock` | a local World mock for development without a key |
| `pnpm llms` | rebuild `llms-full.txt` and copy the agent files into `public/` (a test fails if they drift) |
| `pnpm stats`, `pnpm volume` | internal stats from the live site: volume, traffic, funnel, usage, retention; `--days 7`, `--since/--until`, `--all`, `--json` (needs the admin or scheduler token, [STATS.md](docs/STATS.md)) |
| `pnpm flight:builder status <address>` | Phoenix Flight builder check; `register` builds and simulates the one-time builder registration for the owner to sign ([STATS.md](docs/STATS.md#phoenix-builder-fees-flight)) |
| `pnpm brand` | regenerate the favicons, app icons, badge, marks and lockups from `app/_lib/brand.ts` ([BRAND.md](docs/BRAND.md)) |
| `node scripts/screens.mjs http://localhost:3000` | desktop and phone screenshots of every product route into `docs/screens/` (`BOOK=<address>` for the personalised views) |
| `node scripts/measure-ui.mjs http://localhost:3000` | route budget against `pnpm start`: HTML, JS, CSS and font bytes, and LCP on a throttled phone ([PERF.md](docs/PERF.md)) |
| `node scripts/measure-10x.mjs <base> [route ...]` | TTFB, LCP, CLS (with the elements that shifted), load and bytes on a desktop and a throttled phone, live or local |
| `node scripts/audit-10x.mjs <base> <outDir> [route ...]` | each route at 1440, 1024 and 390: first-fold screens, horizontal overflow and layout shift over 5 s after load |

## Pages

| Route | What it is |
|---|---|
| `/` | Landing, on live data: the next release, a live dashboard, World's SOL rounds, liquidation stats, how it works, proof, roadmap |
| `/app` | App home: the next high-impact release, the crowd's odds and how it moves Phoenix markets |
| `/events`, `/e/[id]` | Every scheduled release as a fixture list and a two-week heat calendar; one page per release |
| `/markets`, `/markets/[symbol]` | Every Phoenix perp with sparklines and event risk; a market's chart with releases and liq lines |
| `/trade/[market]` | The trade terminal: chart with releases on the axis, book, tape, ticket with liq odds, World rounds |
| `/predictions` | World first, then the crowd's odds on every release that moves a Phoenix perp, labelled as data |
| `/portfolio`, `/w/[address]` | Your Phoenix account, or any wallet read-only: equity, PnL, positions with odds, histories |
| `/w/[address]/n/[pos]` | The Neutralize ticket: Timeout, Shield, Hedge, Floor |
| `/board` | Liquidation board: where leverage breaks into the next release, across all of Phoenix |
| `/receipts`, `/r/[id]`, `/calibration` | Quotes frozen before each release and what happened; accuracy and the backtest |
| `/proof` | Live receipts, every open Phoenix position priced into the next release, who is asking for this, data sources, and a dated changelog |
| `/how-it-works`, `/about` | Why release windows liquidate leveraged traders; who Brace is for, self-custody, FAQ and the hackathon brief |
| `/w/[address]/restore/[id]` | After a Timeout: buy back the size it cut, with the slippage cap the trader chose |
| `/alerts` | A heads-up before a release moves your positions |
| `/embed/[address]` | The embed card for wallets |
| `/terms` | Terms and privacy |

## Docs

| Doc | What it covers |
|---|---|
| [JUDGE-REVIEW.md](docs/JUDGE-REVIEW.md) | This repo scored as a judge would, every gap and how it was closed |
| [ONCHAIN.md](docs/ONCHAIN.md) | Every on-chain action, signature and what it proves |
| [ONCHAIN-PROOF.md](docs/ONCHAIN-PROOF.md) | Every on-chain action a user can take: code path, program per network, signer, and the devnet and simulation runs that test it |
| [brief.md](docs/brief.md) | The original product brief: pitch, problem, first user, the math (written before Kalshi was dropped) |
| [MODEL.md](docs/MODEL.md), [BACKTEST.md](docs/BACKTEST.md) | The liq-odds model, its inputs, limits and calibration |
| [API.md](docs/API.md), [openapi.json](docs/openapi.json) | The public API |
| [INTEGRATIONS.md](docs/INTEGRATIONS.md) | Every integration in one place: Phoenix, World, Privy and wallets, Timeout, odds data; code paths, signing, failure handling, tests and proofs |
| [PHOENIX.md](docs/PHOENIX.md), [WORLD.md](docs/WORLD.md), [DATA.md](docs/DATA.md) | Phoenix, World, and the odds data, calendar and venues |
| [TRADE.md](docs/TRADE.md), [HEDGE.md](docs/HEDGE.md), [TIMEOUT.md](docs/TIMEOUT.md), [BLINKS.md](docs/BLINKS.md) | Neutralize, the Hedge and Neutralize section, the Timeout program, the embed and Blink |
| [SECURITY.md](docs/SECURITY.md) | The internal security review: scope, findings and fixes, test evidence, program ids and upgrade authority |
| [PORTFOLIO.md](docs/PORTFOLIO.md) | The portfolio's sources, what each shows when it fails, reconciliation after a transaction |
| [RECEIPTS.md](docs/RECEIPTS.md), [JUDGING-WEEK.md](docs/JUDGING-WEEK.md) | The receipts loop, commitments, and the judging-week runbook |
| [AI.md](docs/AI.md) | Brace AI: the panel, its stream, tools, grounding, safety |
| [MARKETS.md](docs/MARKETS.md) | Alerts, Timeout restore links, the dormant venue-agnostic engine |
| [PRODUCT-IA.md](docs/PRODUCT-IA.md), [DESIGN.md](docs/DESIGN.md), [DESIGN-FRAMER.md](docs/DESIGN-FRAMER.md), [DESIGN-REVIEW.md](docs/DESIGN-REVIEW.md), [BRAND.md](docs/BRAND.md) | Structure, design system, the design review, brand |
| [PERF.md](docs/PERF.md) | Every performance measurement, with method |
| [STATS.md](docs/STATS.md) | Internal stats: how orders are recorded and verified, volume, analytics and privacy, the dashboard, API and CLI, turning on Flight builder fees |
| [PROOF-REFERENCES.md](docs/PROOF-REFERENCES.md) | How each public quote was read |

Brace shows modeled odds, not advice. Every transaction is the trader's own.

## License

Brace's code and docs are under the [MIT License](LICENSE), Copyright (c)
2026 Adityaakr. The MIT License does not cover third-party material bundled
with Brace:

- Logos and marks (Phoenix, World, Solana, wallets, data sources and the
  agencies in `public/brands/`) belong to their owners. Brace shows them only
  to name those integrations and sources.
- Photos of people quoted on the site (`public/people/`) belong to their
  owners.
- Fonts keep their own licenses. Inter Tight, Archivo and Geist are under the
  SIL Open Font License 1.1, self-hosted by `next/font`.
- Dependencies keep their own licenses ([`package.json`](package.json),
  [`programs/timeout/Cargo.toml`](programs/timeout/Cargo.toml)).
