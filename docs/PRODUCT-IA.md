# Product structure: how Brace presents the platform

This is the information architecture of the app: what the sections are, what each page leads with, and why. It replaces the eight-section structure of the Framer redesign (`b047be8`). The visual language is unchanged: tokens, type, cards, pills and motion are still the ones in [DESIGN-FRAMER.md](DESIGN-FRAMER.md).

- **Reference captures:** [product-ref/](product-ref/README.md) has 23 screenshots of 8 platforms, taken Dec 4 2026, with notes per platform.
- **Screens:** [screens/](screens/) has the new pages at desktop and phone. [screens/before/](screens/before/) has the same pages from `b047be8`. Files named `*-mine-*` show a real Phoenix wallet saved as the book.
- **Performance:** [PERF.md](PERF.md#product-structure-app-five-sections-and-the-today-command-center--brace-product) has route budgets before and after.

## 0. Now: a trading platform (Dec 4 2026, `brace-shell`)

Sections 1–4 below record the restructure into five sections. The product has since become a place to trade, not only a risk screen:

- **Landing at `/`, app at `/app`.** Signed-out visitors land on a marketing page in the Framer/Nebulink language, built on live data only: the next release with a countdown, a live dashboard (SOL, BTC, ETH, open interest, SOL's chart with releases marked, next events, most at risk), a live marks and crowd-odds ticker, the liquidation numbers with their sources next to live modeled odds, the top markets, the week ahead, how it works (calendar, odds, terminal, Neutralize), a leverage slider that shows liq odds on a real market through the next release, self-custody with Privy, data sources, who it is for, live proof, a roadmap, the FAQ and a final CTA. "Open the app" goes to `/app`; since Dec 8 2026 the logo inside the app goes back to the landing (`/`), and Home in the section nav opens `/app`. Signed-in visitors are not redirected away from `/`, so the landing stays prerendered.
- **Sections:** Home, Trade, Markets, Events, Predictions, Portfolio, Proof, in the header of every app page. Below 1024px they wrap to a scrolling row under the brand, so a phone reaches every section; the phone tab bar keeps Home, Markets, Trade, Events and Portfolio. A category bar sits under the header (on phones only on Markets and Events, which it filters), and a search palette opens with `/` or ⌘K (see [Header logo and search palette](#header-logo-and-search-palette-dec-8-2026)). The header stays after a client navigation from the landing (the landing stays mounted in a hidden `<Activity>`, so its "hide the app chrome" rule only matches while it is on screen).
- **Predictions** (`/predictions`) is every question Jupiter, Polymarket and Hyperliquid price on the events that move Phoenix perps: a lead card for the next high-impact question (outcomes, the week's odds, depth, every venue, the perps its event moves at a leverage, how it resolves), a "resolving next" list grouped by resolve time, and every question as one filterable, sortable row that opens into its venues, the event it resolves on, the perps that event moves and their 20x liq odds. The Kalshi strike board is its second view (`/markets/predictions`). The home page shows three of these questions, and Markets opens with the events that move its perps.
- **Trade** keeps Phoenix as the venue and puts Brace's event-risk deck above the market strip (see [TRADE.md](TRADE.md#trade-terminal-tradesymbol)). The landing's "Start trading" opens it, "Explore the markets" opens Markets with its event band. Today folded into the app home (`/app`), and `/today` redirects there. My risk became Portfolio: `/risk` redirects to `/portfolio?tab=risk`, and `/w/demo` redirects to `/portfolio`.
- **No demo anywhere.** The demo book, the guided tour, sample receipts and the sample board are gone. A signed-out visitor sees live data and a Sign in button (Privy: email, Google or X, with a Solana wallet created for them, or Phantom, Solflare and Backpack). Proof pages show honest pending states until the receipts loop has data.
- **App home** (`/app`) leads with the next high-impact event, its crowd odds and a 7-day chart, and the Phoenix markets it moves. Beside it are breaking moves and the markets most at risk into the next print. Below are markets to watch and the week ahead (references: Polymarket and Kalshi home pages).
- **Events** covers the whole calendar, filtered by category and impact: macro, rates, earnings, crypto, commodities, politics, sports. Every row has an event page with its impact on every market at 5x, 10x, 20x and max.
- **Markets** is a sortable perps table with sparklines, a watchlist, asset-class tabs and an "event this week" filter.
- **Portfolio** follows the HyperLink portfolio reference. It shows equity, a PnL chart (24h, 7d, 30d), range PnL, volume, fees and funding, and margin used. Tabs cover positions, open orders, event risk, balances, trade history, funding, order history and transfers. Deposit, withdraw and subaccount transfer are built and simulated server-side and signed by the user. `/w/[address]` shows any wallet read-only.
- **Proof** (receipts, accuracy, the board) and Alerts use the same compact app header as every other screen. `/terms` covers terms and privacy.

Screens are in [screens/](screens/). Route budgets before and after are in [PERF.md](PERF.md#product-shell-home-events-markets-portfolio-proof-alerts-terms--brace-shell).

### Header logo and search palette (Dec 8 2026)

- **Logo.** The Brace Markets lockup in the app header (one header, on every app page and on phones) links to `/`. Keyboard focus keeps the global focus ring. The shell e2e (`landing calls to action…`) follows the logo from `/trade/SOL` and `/markets` back to the landing.
- **Search palette** (`app/_components/shell/Search.tsx`, logic in `palette.ts`). It is a native modal `<dialog>`: focus stays inside it, Esc closes it, and the shared dialog exit in `app/motion.css` plays. It opens with a transform and opacity transition from `@starting-style`. On phones (below 720 px) it is a full-screen sheet with a Cancel button.
  - **Empty query:** Recent (the last five picks on this device), Top markets by open interest, World markets, Up next (events) and Pages.
  - **Typed query:** Markets, World markets, Events and Pages, ranked exact symbol, then prefix, then word start, then contained, with the match highlighted and "+N more" per group.
  - **Rows:** markets show the Phoenix logo, mark price, 24h change and a 24-hour sparkline (`/api/v1/sparks`; left blank when Phoenix returns no candles). Events show a category icon, date, countdown and impact. World markets show the asset logo with the World mark and World's leading odds ("Up · 1h", or the Fed's most likely bracket), or "Odds when World answers" if World did not answer in time.
  - **Keys:** ↑↓ wrap, Home/End, PageUp/PageDown, ↵ opens, ⌘/Ctrl ↵ opens in a new tab, Esc closes. The footer shows the key hints.
- **Index.** `GET /api/v1/search` now also carries each market's logo (`l`) and colour (`k`), `asOf`, and `world`: World's Up/Down series for SOL, BTC, ETH, HYPE and XRP and the Fed decisions World lists, with odds read within 2 s per World call. `world` is empty when World is not configured on the deployment (no `WORLD_API_KEY`, as in CI), so the palette never lists a dead venue.
- **Tests.** `app/_components/shell/palette.test.ts` (18 unit tests: grouping, ranking, caps, keys, highlighting, countdowns, recents). In `e2e/shell.spec.ts`, "search groups its results and walks them with the keyboard" (its World assertion depends on `/api/world/status`) and "on phones search opens as a full-screen sheet".

## 1. What a first-time trader and a judge saw

The audit used the live site on Dec 4 2026, at 1440 px and 390 px. Before screens are in [screens/before/](screens/before/).

| # | Problem | Where |
|---|---|---|
| 1 | **Eight equal top-level sections.** Today, Events, Markets, My risk, Board, Receipts, Accuracy and Alerts all had the same weight. Three of them (Board, Receipts, Accuracy) are evidence, not tasks. On phones, four of them were hidden under "More". | header, tab bar |
| 2 | **Today never showed *your* book.** It led with a 64 px centred headline and two buttons, then the next print, the week and the movers. The odds came from a fixed "SOL long at 20x" example. Your own positions were two clicks away, on another section. | [today-desktop](screens/before/today-desktop.jpg) |
| 3 | **Every app page opened with a ~350 px hero.** A centred headline in a light-leak band pushed the data below the fold on a laptop, and nearly two screens down on a phone. | all `page-head` routes |
| 4 | **The book was a list, not a picture.** On `/w/[address]`, "the slate" listed events with the worst odds per event. Which position each event hurt, and by how much, needed a tap per event. | [wallet-demo-desktop](screens/before/wallet-demo-desktop.jpg) |
| 5 | **A market page did not know what you hold.** `/markets/SOL` had four big stat tiles, a chart, and a table of odds by leverage "for a new position". A trader holding SOL had to leave the page to see their own odds. | [market-sol-desktop](screens/before/market-sol-desktop.jpg) |
| 6 | **An event page asked for your wallet last.** "What does it do to your book?" came fifth, after the board, the market odds and the outcomes. | [event-desktop](screens/before/event-desktop.jpg) |
| 7 | **Connecting a wallet changed nothing.** It only added a "My book" item to the wallet menu. Pages kept showing the demo book. | header |
| 8 | **The calendar was the same for everyone.** Nothing marked how big a release is, or which releases move the book you hold. | [events-desktop](screens/before/events-desktop.jpg) |

## 2. What the big platforms do

The table lists the patterns that decided the structure. Each links its capture. Polymarket, Kalshi, Coinbase, Hyperdash, Forex Factory and Investing.com blocked automated access from this network. Robinhood's prediction markets and Jupiter Predict stand in for event-first discovery; TradingView's calendar stands in for Forex Factory ([coverage](product-ref/README.md#coverage)).

| Pattern | Who | Evidence |
|---|---|---|
| **Few destinations, the same on desktop and phone.** Hyperliquid's phone bar is Markets · Trade · Account. Jupiter and Robinhood keep 4–6 items. Notifications are an icon in the header, not a section. | Hyperliquid, Jupiter, Robinhood | [hyperliquid-trade-phone](product-ref/hyperliquid-trade-phone.jpg), [jupiter-perps-phone](product-ref/jupiter-perps-phone.jpg), [robinhood-econ-phone](product-ref/robinhood-econ-phone.jpg) |
| **The home leads with your account, and names the risk with the fix next to it.** Jupiter's portfolio shows a line like "8% from liquidation" in red with a one-tap Review. | Jupiter, Robinhood | [jupiter-portfolio-desktop](product-ref/jupiter-portfolio-desktop.jpg), [robinhood-home-desktop](product-ref/robinhood-home-desktop.jpg) |
| **Signed-out pages keep the full layout.** They show the real shape with sample data or N/A, plus "paste any wallet to view" read-only. | Hyperliquid, Jupiter | [hyperliquid-portfolio-desktop](product-ref/hyperliquid-portfolio-desktop.jpg), [jupiter-portfolio-desktop](product-ref/jupiter-portfolio-desktop.jpg) |
| **A ticker strip above the chart.** Mark, 24h change, volume, OI and a funding countdown sit in one row, so the chart starts high on the page. | Hyperliquid, Binance, Bybit | [hyperliquid-trade-desktop](product-ref/hyperliquid-trade-desktop.jpg), [binance-futures-desktop](product-ref/binance-futures-desktop.jpg), [bybit-futures-desktop](product-ref/bybit-futures-desktop.jpg) |
| **Chart left, your position and account health right.** Liq price is a standard column, and the margin ratio stays in view while you trade. | Binance, Hyperliquid, Drift | [binance-futures-margin-desktop](product-ref/binance-futures-margin-desktop.jpg), [drift-trade-desktop](product-ref/drift-trade-desktop.jpg) |
| **Sub-views as tabs inside a section.** For example: Positions, Open Orders, TWAP, Trade History; or Chart, Info, Trading Data. | Hyperliquid, Binance | [hyperliquid-trade-desktop](product-ref/hyperliquid-trade-desktop.jpg), [binance-futures-desktop](product-ref/binance-futures-desktop.jpg) |
| **Event cards that carry the answer.** The date, the leading outcome and its odds, and the action are all on the card, so you can act without opening it. | Robinhood, Jupiter Predict | [robinhood-predict-desktop](product-ref/robinhood-predict-desktop.jpg), [jupiter-predict-econ-desktop](product-ref/jupiter-predict-econ-desktop.jpg) |
| **The event page puts the decision next to the odds.** Probability and contracts on the left, a sticky ticket on the right. | Robinhood | [robinhood-fed-event-desktop](product-ref/robinhood-fed-event-desktop.jpg) |
| **Calendar rows with an importance glyph and a countdown** where the actual value will land. | TradingView | [tradingview-calendar-desktop](product-ref/tradingview-calendar-desktop.jpg) |
| **Liquidation levels as heat, with one plain sentence over the numbers.** | CoinGlass | [coinglass-heatmap-desktop](product-ref/coinglass-heatmap-desktop.jpg), [coinglass-liquidations-desktop](product-ref/coinglass-liquidations-desktop.jpg) |

## 3. The new structure

### Navigation: five sections, one bell

```
 Desktop header pill                                        Phone tab bar (same five)
 ┌──────────────────────────────────────────────────────┐   ┌──────────────────────────┐
 │ Brace  Today Events Markets My risk Proof  ⏱Jobs 🔔 ⎔ │   │ Today Events Mkts Risk Proof │
 └──────────────────────────────────────────────────────┘   └──────────────────────────┘
          │      │       │        │       └ Receipts · Accuracy        (sub-tabs)
          │      │       │        └ /risk paste screen, or the saved book (/w/<address>)
          │      │       └ Perps · Liquidation board · Prediction odds  (sub-tabs)
          │      └ the calendar; /e/<id> for one release
          └ the command center
```

| Section | Holds | Was |
|---|---|---|
| **Today** | the command center (below) | Today |
| **Events** | `/events`, `/e/[id]` | Events |
| **Markets** | Perps (`/markets`, `/markets/[symbol]`), **Liquidation board** (`/board`) | Markets + Board |
| **My risk** | `/risk`, then the saved book `/w/[address]` and its tickets `/w/[address]/n/[pos]` | My risk |
| **Proof** | Receipts (`/receipts`, `/r/[id]`), Accuracy (`/calibration`) | Receipts + Accuracy |
| 🔔 (header) | `/alerts` | Alerts |

**Why.**
- **Five is what fits a phone bar without a drawer.** The phone and desktop now show the same five, so nothing is hidden under "More". Hyperliquid, Jupiter and Robinhood all keep their destinations in single digits.
- **The board is market data.** It shows how much OI sits one print from liquidation, per market and leverage. That is CoinGlass's liquidation map, which lives with the markets, so it moves next to them.
- **Receipts and accuracy answer one question: can I trust the number?** One section, "Proof", says that. It is also where a judge looks for honesty.
- **Alerts is a setting you visit once.** Every exchange keeps notifications as a header icon. The bell is also where a "Remind me" on the next print goes.
- **Old URLs keep working.** Only the grouping changed. No route was renamed or removed.

### Today: the command center

```
 Desktop ≥1080 px                                         Phone
 ┌───────────────────────────────────────┬──────────────┐ ┌────────────────────┐
 │ Your book · live   equity  notional  n│ Next print   │ │ Title · tour       │
 │ ┌───────────────────────────────────┐ │ US jobs      │ │ Your book (matrix, │
 │ │ Your SOL long 20x: 9.7% liq odds  │ │ 10:48:26     │ │  scrolls sideways, │
 │ │ through jobs (139x quiet) [Neutr.]│ │ ±1.8% SOL    │ │  position sticky)  │
 │ └───────────────────────────────────┘ │ OI at risk   │ │ Next print         │
 │        Jobs   Fed    CPI    MU        │ [Event][Bell]│ │ Fed odds           │
 │ SOL L  9.7%   8.1%   9.7%   —  [Neutr]│──────────────│ │ Up next (swipe)    │
 │ ETH L  0.86%  2.5%   3.1%   —  [Neutr]│ Fed odds     │ │ Movers             │
 │ BTC S  <.01%  <.01%  <.01%  —  Clear  │ (Kalshi)     │ └────────────────────┘
 └───────────────────────────────────────┴──────────────┘
 Up next: event cards (impact, countdown, typical move) → swipe
 What moved on Phoenix: up / down / crowded
```

The page answers the trader's three questions in order:
1. **What is coming?** The next print in a sticky right rail: countdown, the typical SOL move, OI at risk, and "Remind me".
2. **What does it do to me?** The **risk matrix**: one row per position, one column per upcoming release, and in each cell the liq odds against a quiet day, shaded by band.
3. **What do I do?** "Neutralize" on the worst row, the one-sentence alarm with its own button, and every cell links to the ticket for that position through that release.

**The book is the saved book.** Pasting a wallet, or connecting one, saves it on the device. It is stored in a first-party cookie holding only the public address, and validated before any fetch. Today, market pages, event pages and the events list read it server-side, so the first paint already shows your exposure. "Switch wallet" clears it.

**Empty state = onboarding.** With no book saved, the same card shows the paste field and the Connect button, and under them the demo book. The demo book is real model output over a fixed account, labelled "Demo book · sample positions". This follows Hyperliquid and Jupiter: a signed-out page keeps its full shape, so a first-time trader sees exactly what they will get. A saved wallet with nothing open, or one Phoenix could not read, says so in a line and falls back to the demo.

**Below the fold.** "Up next" is a row of event cards in the Robinhood / Jupiter Predict style. Each card has the kind chip, the economic calendar's impact marker, the date, the modeled typical move ("ETH ±2.0%") and a countdown. Then the movers.

### Events and an event page: event-first

- **`/events`.** It opens on the next two weeks: four stat cards, then fourteen New York days as two week rows (each day's load as a heat fill, its top two events with time and impact). Picking a day filters the list to it (`?day=`). Then the next high-impact event opened up. Every row has TradingView's importance glyph: three bars, coral for macro (moves every perp), amber for earnings (moves one). Each row also shows the crowd's headline with its day's move (or consensus against the prior print), the two markets it moves most with their typical move, and the worst liq odds at the leverage picked in the toolbar (5x, 10x, 20x or the market max; `?lev=`). A row opens into its analysis: one deterministic sentence on what the numbers mean, the markets it moves, the crowd's top outcomes, past releases ("Not enough history" where Brace has not measured any) and Phoenix open interest riding in. With a book saved, every release that moves it carries a **"Your book"** chip, so the calendar is personal.
- **Brace AI slot.** Every event surface (calendar rows, the featured event, the cards above `/markets`, the event page) renders one `AskBrace` entry point. The contract for the assistant is in `app/_lib/ai.ts`: the element carries `data-ask-brace="event"`, `data-ask-id` and `data-ask-title`; with Brace AI on (`BRACE_AI_ENABLED`) it opens the Brace AI drawer about that event ([AI.md](AI.md)), and without it, it is a quiet "Soon" chip.
- **`/e/[id]`.** This page now leads with **what this release does to your book**: a one-column matrix with the ticket on each row. Without a book, the paste field sits there instead of at the foot. Next come the market's odds (the decision next to the odds, as on Robinhood's event page), then the board and the outcomes. Under its impact table, **How it moved after past releases** shows BTC, ETH and SOL's typical, 1-in-4 and worst hour after the last prints of that kind, against a quiet hour a week earlier, and the head of the page reads the numbers in one sentence.

### Markets and a market page: chart, events, odds and your exposure

- **The Markets section has three sub-tabs:** Perps, Liquidation board and Prediction odds.
- **`/markets/[symbol]` is laid out like an exchange.**
  - The four stat tiles became one **ticker strip** (OI, volume, funding, fee, next release with its countdown).
  - Below it: the event chart on the left, and on the right a rail with **"Your SOL position"** and the leverage table. "Your SOL position" shows your position's liq odds through the next releases, with Neutralize. The leverage table now uses band colours in place of band chips, so it fits the rail.
  - Below the chart: the market's calendar (past releases with the move they caused) and the prediction market's odds for the next release.
- This one page now ties together the chart, the events, the odds and your exposure.

### My risk: the book as a picture

- `/w/[address]` keeps its headline, position cards, scenarios and tour. The slate list is replaced by **"Your book, print by print"**, the same matrix as Today.
- The guided tour's second stop now explains the grid. The tour still walks the real page: ?tour=1, six stops, and "Check your own wallet" at the end.
- `/risk` offers **Connect** next to Paste. A connected wallet is saved as the book and the page re-renders with it.

### Proof

Receipts and Accuracy share one sub-tab row, with the compact page head. On Accuracy the title and lede are now part of the prerendered shell, which brought its LCP from 1072 ms to 700 ms ([PERF](PERF.md#product-structure-app-five-sections-and-the-today-command-center--brace-product)).

### Every app page: a compact header

- `.page-head` is now a left-aligned title row: a 28–44 px heading, the lede, and the actions on the right. It sits on dimmer light leaks.
- The landing page keeps the template's centred hero. App pages open like trading screens, so the data starts above the fold.

## 4. What moved, merged or went

| Change | Detail |
|---|---|
| **Moved** | Board → Markets, as "Liquidation board". Receipts and Accuracy → Proof. Alerts → the header bell; the footer still links it. The event page's paste field → the top of the page. |
| **Merged** | My risk's "slate" list and the per-event worst-odds rows → the risk matrix, also used on Today, market pages and event pages. A market's four stat tiles → one ticker strip. |
| **Went** | The "More" dropdown and the phone "More" sheet. The `MarketsTabs` component, replaced by `SectionTabs`. Today's fixed "SOL long at 20x" stat, replaced by your book or the demo book through every release. |
| **New** | The saved book: `brace_book` cookie plus localStorage, set by paste, by connect and by opening a book. `app/_lib/matrix.ts`, with tests. `RiskMatrix`, `SectionTabs`, `Impact`, `ForgetBook`. `scripts/screens.mjs`; `BOOK=<address>` captures the personalised views. |

Nothing is mocked in production. Every number on these pages comes from Phoenix, the BLS/Fed/BEA calendars, Jupiter / Polymarket / Hyperliquid odds data or the odds engine. The demo book is the engine run over a fixed account, and it is labelled wherever it appears.
