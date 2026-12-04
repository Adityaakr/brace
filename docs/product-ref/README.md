# Product reference: how trading and risk platforms present themselves

Captured 2026-12-04, signed out, public pages only. Desktop shots are 1440x900 first-viewport. Phone shots are 390x844 at 2x with an iPhone user agent. A few shots were scrolled to a specific panel; those are noted below. Cookie banners were dismissed with "Reject" where possible. Fixed ad and cookie overlays on CoinGlass were hidden before capture. No sign-ins, no wallets, no personal data.

Everything below comes from the screenshots or the page text captured with them. Anything from memory is marked *(memory)*. The market data in the shots (BTC about $52k, down 12% on the day; Fed "hike 25bps" at 92%) is what the sites showed on the capture date.

## Coverage

| # | Platform | Status | Files |
|---|---|---|---|
| 1 | Hyperliquid | Captured | [trade desktop](hyperliquid-trade-desktop.jpg), [trade phone](hyperliquid-trade-phone.jpg), [portfolio desktop](hyperliquid-portfolio-desktop.jpg) |
| 2 | Hyperdash | **Blocked**: Cloudflare "Performing security verification" page, still there after waiting 12s | none |
| 3a | Binance Futures | Captured, not geo-blocked from this network | [BTCUSDT desktop](binance-futures-desktop.jpg), [margin ratio panel, scrolled](binance-futures-margin-desktop.jpg) |
| 3b | Bybit | Captured, not geo-blocked | [BTCUSDT desktop](bybit-futures-desktop.jpg) |
| 4 | Coinbase Advanced | **Blocked**: Cloudflare verification on both `/advanced-trade/spot/BTC-USD` and `/explore` | none |
| 5 | Robinhood | Captured | [home](robinhood-home-desktop.jpg), [prediction markets, Featured](robinhood-predict-desktop.jpg), [Economics category](robinhood-econ-desktop.jpg), [Economics phone](robinhood-econ-phone.jpg), [Fed decision event](robinhood-fed-event-desktop.jpg) |
| 6 | Polymarket | **Blocked**: connection timed out from this network (browser and curl), so this is a network-level block, not a page | none. See Jupiter Predict and Robinhood for event-first stand-ins |
| 7 | Kalshi | **Blocked**: connection timed out; curl to `www.kalshi.com` returned 429 | none |
| 8 | Jupiter | Captured | [perps desktop](jupiter-perps-desktop.jpg), [perps phone](jupiter-perps-phone.jpg), [portfolio, signed-out](jupiter-portfolio-desktop.jpg), [Predict, Trending](jupiter-predict-desktop.jpg), [Predict, Economics](jupiter-predict-econ-desktop.jpg) |
| 9 | Drift | Partly captured: the app shell loaded, but the protocol is paused (site banner) and the chart and book failed with an RPC error | [trade desktop](drift-trade-desktop.jpg) |
| 10 | TradingView | Captured | [economic calendar desktop](tradingview-calendar-desktop.jpg), [calendar phone](tradingview-calendar-phone.jpg), [SOLUSD symbol](tradingview-symbol-desktop.jpg) |
| 11 | CoinGlass | Captured. The two given URLs return nginx 404; the live ones are `/liquidations` and `/LiquidationHeatMap/BTC` | [home](coinglass-home-desktop.jpg), [liquidations, scrolled to the heatmap](coinglass-liquidations-desktop.jpg), [BTC liquidation heatmap](coinglass-heatmap-desktop.jpg) |
| 12 | Forex Factory / Investing.com | **Blocked**: Forex Factory shows Cloudflare verification; Investing.com returns 403 | none. TradingView's calendar covers this pattern |

---

## 1. Hyperliquid

**(a) Navigation.** The desktop has a single top bar with 8 items: Trade, Portfolio, Earn, Vaults, Staking, Referrals, Leaderboard, More▾. On the right are Connect, language, theme and settings. On the phone, a hamburger holds those same items plus Testnet, Explorer, Sub-Accounts, API, Builder Codes, Multi-Sig, Points, Funding Comparison, Announcements, Stats, Docs and Support. The phone also has a **3-item bottom bar: Markets · Trade · Account** ([phone](hyperliquid-trade-phone.jpg)).

**(b) Hierarchy (trade).**
1. A market strip: pair, a `10x` max-leverage chip, Mark, Oracle, 24h Change, 24h Volume, Open Interest, and **Funding / Countdown `0.0013% 00:43:06`**.
2. Below it, three columns: the chart (about 60%), Order Book/Trades, and the order ticket.
3. Under the chart, a full-width tabbed table.

On the phone, the chart, Order Book, Trades and Funding become tabs, and positions sit below the chart.

**(c) Positions and risk.**
- The Positions table columns are Market, Size, Position Value, Entry Price, Mark Price, PNL (ROE %), **Liq. Price**, Margin and Funding. Several headers are dotted-underlined, which marks a tooltip.
- The ticket shows **Liquidation Price**, Order Value, Margin Required, Slippage and Fees before you submit.
- The bottom-right "Unified Account Summary" (from page text) lists Unified Account Ratio, Portfolio Value, Unrealized PNL, Perps Maintenance Margin and Unified Account Leverage.
- Notifications are an "Announcements" toast stack in the bottom-right corner (new order type, new listing).
- The footer has an "Online" status pill.

**(d) Signed-out.** The full layout still renders. The table reads "No open positions yet". The ticket's submit button becomes **Connect**, and Liquidation Price, Order Value and Margin Required show N/A. The Portfolio page keeps its whole shape too ([portfolio](hyperliquid-portfolio-desktop.jpg)):
- an action row: Link Staking, Swap Stablecoins, EVM⇄Core, Account Type, Send, Withdraw, Deposit
- cards for 14 Day Volume and Fees
- a "Perps + Spot + Vaults / 30D" card: PNL, Volume, Max Drawdown, Total Equity, Trading Equity, Earn Balance
- a chart with Account Value / PNL / Perps PNL tabs
- the same tabbed table, all at $0

**(e) Event-first.** None, apart from the funding countdown.

## 2. Binance Futures

**(a) Navigation.** A top bar with a home icon, then Futures▾, Options▾, Trading Bots▾, Copy Trading, Smart Money, Campaigns▾, Data▾, More▾. That is 8 items, most with dropdowns. A favourites ticker strip sits under the bar (BTCUSDT −12.17%, ETHUSDT, BNBUSDT). The footer has a "Stable connection" pill, a scrolling ticker, and links to Campaign Center, Announcements and Futures Chatroom.

**(b) Hierarchy.**
1. A symbol header: price, Mark, Index, **Funding (8h) / Countdown `0.01000% / 04:42:07`**, 24h High/Low/Vol, Open Interest.
2. The chart, with Chart/Info/Trading Data tabs.
3. Order Book and Trades.
4. The ticket on the right.
5. The positions tabs at the bottom.

**(c) Positions and risk.**
- The bottom tabs are Positions (0), Open Orders (0), Order History, Trade History, Transaction History, Position History, Bots, Assets. Counts sit in the tab labels.
- A dedicated **Margin Ratio** panel sits under the ticket: Margin Ratio with a small gauge icon at 0.00%, then Maintenance Margin and Margin Balance, then Transfer, Buy Crypto and Swap ([scrolled shot](binance-futures-margin-desktop.jpg)).
- The ticket header has three mode buttons: `Cross` · `20x` · `S`.

**(d) Signed-out.**
- The positions area says "Log In or Register Now to trade".
- The ticket swaps its submit for Register Now (primary yellow) and Log In.
- A **coach-mark** is anchored to the order-type tabs: "The stop market and stop limit order types have been combined into Conditional Orders…".

**(e) Event-first.** None.

## 3. Bybit

**(a) Navigation.** The top bar has Buy Crypto▾, Markets, Trade▾, TradFi▾, Tools▾, Finance▾, Derivatives Info▾, Discover▾, More▾ (9 items). The search box shows a trending symbol (🔥 OGNUSDT), followed by Log In and Sign Up.

**(b) Hierarchy.** It follows the same exchange template as Binance:
1. A header with price, Change %, 24H High/Low/Turnover, and **Funding Rate / Countdown `0.0006% / 04:41:51 (8h)`**.
2. The chart, with Chart/Overview/Data/Feed tabs and a "TradingView Alert" button in the chart toolbar.
3. The order book, with a **B 1% / 99% S buy/sell pressure bar**.
4. The ticket.

**(c) Positions and risk.**
- The bottom tabs are Open Orders, Positions, Order History, Trade History, Assets, Borrowings, Tools, P&L.
- The ticket has Cross / 10.00x dropdowns, Limit/Market/Chase Limit, a quantity slider from 0 to 100%, and Value/Cost.
- A "Contract Details BTCUSDT" panel sits below (Index Price, Mark Price, OI).
- A Promotions toast appears in the bottom-right.

**(d) Signed-out.** The table says "Please Log In or Sign Up first." The ticket shows Sign Up and Log In, plus a **"Demo Trading"** link, which is a no-risk on-ramp.

**(e) Event-first.** None.

## 4. Robinhood

**(a) Navigation.**
- **Marketing site:** a top bar with What We Offer▾, Agents▾, Crypto▾, Predict, Gold, Legend, Learn, Support (8), then a locale picker, Log in and Sign up, then a lime promo strip ([home](robinhood-home-desktop.jpg)).
- **Prediction markets:** a separate chrome. It has a wide search box, Learn/Blog/Careers/Help and Log In/Sign Up, plus a horizontally scrolling **category tab row of 20**: Featured, Sports▾, Live, 15 min, NBA▾, Climate▾, Companies▾, Commodities▾, Crypto▾, Economics▾, Education▾, Elections▾, Entertainment, Financial, Metals, Midterms, Politics, NHL, WNBA, Technology. The row has a › arrow.
- **Phone:** an app-install banner ("Robinhood ★★★★★ 3.9M Ratings · Get"), and the same tab row with ‹ › arrows ([phone](robinhood-econ-phone.jpg)).

**(b) Hierarchy ([Economics](robinhood-econ-desktop.jpg)).**
1. A **featured-event carousel**: a big title ("Fed rate decision in December 2026"), an outcome legend with live % (Hike 25bps 92%, Hike >25bps 7%, Fed maintains rate 3%), a multi-line probability chart, and one **coloured pill button per outcome with its price** ("Hike rates by 25bps – 92¢"). Pager dots and a pause button sit under it.
2. A **3-column grid of event cards**. Each card shows the date (Dec 10), volume (5,525,321), title, the leading outcome with its % ("Hike 25bps 92%"), and "+ 4 contracts".

On the phone, the carousel collapses to the legend, the chart and a single green "View event details" button.

**(c) Event page ([Fed decision](robinhood-fed-event-desktop.jpg)).**
- On the left: a breadcrumb (Prediction markets / Economics / Fed decision), the title, an outcome legend with prices, the chart with LIVE / 1D / 1W / MAX, and a **"Select a contract"** list (one row per outcome, price chip on the right).
- On the right: a sticky ticket with Buy Yes / Buy No, Quantity, Price (Bid 92¢ · Ask 93¢), Est. cost ("$0.00 commissions and fees"), **"Payout if Yes is correct"**, and a big green "Sign up to trade". Under it is a QR card: "Download or open the Robinhood app to trade event contracts."
- Further down (page text) is a **Timeline**: Trading hours ("24 hours a day, except Thursday 3AM–5AM ET"), "Contract resolves", "Event day: December 9, 2026", "Payout: usually within 1 hour of event resolution". After that comes the full resolution rules.

**(d) Signed-out.** Everything is browsable. The only gate is the ticket CTA ("Sign up to trade") and the app QR code.

**(e) Event-first.** This is the strongest example captured. Category tabs come first, then a featured event with its odds chart, then cards that lead with the date and the leading outcome's %. Sports cards on the Featured tab show live game state (e.g. "Q3 4:02", per page text).

## 5. Jupiter (Solana)

**(a) Navigation.**
- **Desktop:** a collapsible **left sidebar with three labelled groups**:
  - **Trade:** Swap, Pulse, Baskets (New), Perps, Predict, Gacha, 1000x, Bridge (Beta)
  - **Earn:** Lend (New), Vaults (New), Offerbook (Beta), Stake›
  - **Portfolio v3:** Overview, Positions, Transfer, Watchlist

  Then More› and Get Help, about 17 items in all. The top bar has a global "Search anything" field with a `/` shortcut, then Rewards, Settings and Connect.
- **Phone:** a **6-item bottom bar** (Swap, Pulse, Baskets, Perps, Lend, Portfolio). Above it floats a **Chart | Trade segmented pill** that switches between the chart and the ticket ([phone](jupiter-perps-phone.jpg)).

**(b) Hierarchy (perps).**
1. A market list column with All/Favourite/Crypto/Stock tabs. Each row shows symbol, a max-leverage chip (250x), the pool (JLP/Beta), 24h volume, price and change.
2. The chart.
3. The ticket.
4. Under the ticket, a **"Prediction Markets · View all" module**: SOL / BTC / ETH, "Live · 5m", Up 70% / Down 31%, with bars.

**(c) Positions and risk.**
- The ticket shows Entry Price, **Liquidation Price**, Slippage and Total Fees, plus "Lock leverage" and "Add TP/SL" toggles.
- The positions tabs are Positions, Open Orders, History, Funding History. The columns are Position, Value, Entry/Mark Price, **Liq. Price**, Size, Collateral, TP/SL, plus a red "Close All".
- Two checkboxes, **"Positions on chart"** and **"Trade Markers"**, draw your positions on the chart.

**(d) Signed-out.**
- On Perps, the table reads "Connect your wallet to see your trades" with a Connect button.
- **Portfolio signed-out is the best onboarding captured** ([portfolio](jupiter-portfolio-desktop.jpg)):
  - a hero ("The crypto portfolio hub for Solana · Every position across 199 Solana protocols")
  - a **"Wallet address or domain" field**, so you can view any wallet without connecting, next to Connect Wallet
  - **"Try a demo"** persona chips: DeFi whale, JUP staker, Airdrop farmer, All 3
  - a demo card badged **"Sample data"**: Net Worth $2.48M (+3.2% 24h), a value chart, and a Breakdown bar with Category / Platform / Token tabs
  - an **Insights** list grouped Claim / Earn / Your Positions, which includes **"Kamino borrow: 8% from liquidation"** (8% in red), "1 pool is out of range", "$3.12K fees accrued in 2 pools" and "SOL is up 4% today"
- The page text below says: "Insights tell you what to do next. Idle cash, unclaimed rewards, risky loans. Flagged for you, one tap from the fix." It then promotes **"Your weekly brief… What moved this week and what needs you next, in your inbox in two minutes."**

**(e) Event-first (Predict).**
- Predict has a sub-nav of Browse / Combos (New) / Clans / Profile / More.
- Its chip row is Trending, ● Live, For You, a bookmark, then | Sports, Crypto, Politics, Esports, Culture, Economics, Tech, Finance, Weather, Mentions, plus a sort button and a "● Live ›" pill.
- The **Economics** view adds a **left sub-category rail with counts**: All 213, Macro Indicators 76, Inflation 32, Global Rates 31, Fed Rates 27, GDP 15, Housing 12, Trade War 8, Treasuries 7, Taxes 5.
- It shows a **4-column card grid**. Each card has an image, a question ("Fed Decision in December?"), the top two outcomes each with a ¢ price and **inline Yes / No buttons**, "Show More ›", volume ("$95,135,418 vol") and a bookmark. Binary markets swap the rows for two big buttons ("Yes 98.8¢" / "No 1.4¢") ([econ](jupiter-predict-econ-desktop.jpg)).
- Trending leads with a promo hero (Weekly clan PnL race) and live sports cards ("● Live 18–10 · Q1 02:52") ([trending](jupiter-predict-desktop.jpg)).

## 6. Drift

**(a) Navigation.** A top bar with Portfolio, Trade▾, Earn▾, Vaults▾, Leaderboard, More▾ (6). On the right are a **bell icon** (notifications), settings and Connect.

**(b) Hierarchy.** A market header (SOL-PERP, Oracle, Funding / Last 24h (APR), OI, 24h Volume, Market Details), then chart, order book and ticket, with Positions / Orders / Balances / Order History / Position History tabs below.

**(c) Positions and risk.**
- The ticket shows Margin Required, Order Value, **Liquidation Price**, Position and Fees.
- Below it, a "Cross Positions" block (page text, below the fold) shows **Account Health 100.0%**, Total Collateral, Maintenance Margin and Account Leverage 0x.
- The footer has Online, "RPC: Triton RPC Pool 1", "What's New (3)" and the version (v3.5.3).

**(d) System and empty states.**
- A full-width incident banner: "Drift is being paused until further notice due to irregular activity in the protocol…"
- An error toast, "RPC Connection Error… Change RPC", with an **action button inside the toast**.
- The chart and book render as skeleton bars.

**(e) Event-first.** None.

## 7. TradingView

**(a) Navigation.** A top bar with Products, Community, Markets, Brokers, More (5), a search field with ⌘K, EN, a user icon and "Get started". On the phone this becomes a hamburger plus search.

**(b) Hierarchy (economic calendar, [desktop](tradingview-calendar-desktop.jpg)).**
1. "Calendar", then Today, a date picker, ‹ › and the week range "Nov 30 — Dec 6, 2026", with a **timezone clock "08:56 (UTC+5:30)"** on the right.
2. A **7-card week strip**. Each day card shows counts by type (Mon 30: Economic 103, Earnings 247, Dividends 1978, IPO 4), and today is highlighted.
3. Type chips: Economic / Earnings / Dividends / IPO. Then an **importance filter** (bar-chart icon) and "All categories▾".
4. The table, grouped under a day header ("Friday, December 4"), with Actual / Forecast / Prior columns. Each row has time, country flag and name, a **3-bar importance glyph** and the event name.
   - The next event's time sits in a **red chip ("09:30")**, and its Actual cell reads **"Coming in 33:35"** in red.
   - A red rule under the day header marks "now".

**(c) Phone ([phone](tradingview-calendar-phone.jpg)).** The week strip scrolls sideways. Rows collapse to time, then flag and importance glyph, then name, with Forecast and Prior as small "F: 3%" / "P: 10%" labels. A "Sign in with Google" sheet slides up from the bottom.

**(d) Symbol page ([SOLUSD](tradingview-symbol-desktop.jpg)).**
- Breadcrumb, logo with a rank badge (#7), name, exchange selector, an "Open" status pill, price and change, and "As of today at 08:56".
- Tabs: Overview / News / Community / Technicals / Seasonals / Markets / Fundamentals.
- An area chart with a "Prev close" line and a Price / Market cap toggle, then a performance strip (24h → All time).
- Below the fold (page text): "Peers for comparison", **"Key facts today"** (three summary bullets with source counts, plus "Analyze the impact"), and Key stats including **Open interest, Liquidations (24h) 64.45M USD and Funding rate**.

**(e) Event-first.** This is the reference calendar pattern: importance glyphs, a live countdown in the row, and per-day counts in the week strip.

## 8. CoinGlass

**(a) Navigation.** A global stats ticker on top (24h Volume, Open Interest, **24h Liquidation $2.85B +994%**, 24h Long/Short). Then a top bar with Market, Stocks, Exchanges, Open Interest, Funding Rate, Liquidation, Data, Supercharts, Legend, Watchlist, More (11), plus search with a `/` shortcut and Login. A banner ad sits under the bar.

**(b) Hierarchy.**
- **Home ([home](coinglass-home-desktop.jpg)):**
  1. 4 KPI tiles with sparklines or gauges: Open Interest, Liquidation, AVG RSI "NEUTRAL" (segmented gauge), Altcoin Season Index.
  2. A row of panels: Index (Gold, DXY, BTC dominance, exchange balance, **Fear & Greed 7 Extreme Fear**), Top Gainers (5m/30m/4h), OI Change, and Long/Short ratios.
  3. A big asset table with category chips (All, Crypto, TradFi, Spot, …), with Funding Rate, OI and Liquidation (24h) columns.
- **Liquidations ([liquidations](coinglass-liquidations-desktop.jpg)):**
  1. Title, description and a "● LIVE" pill.
  2. A **treemap "Liquidation Heatmap"** sized by $ liquidated and coloured by long- or short-dominance, with 1h/4h/12h/24h, Coin/Exchange and colour-scheme controls.
  3. **Total Liquidations**: 2×2 tiles (1h/4h/12h/24h "Rekt"), each with a long/short split bar.
  4. A **generated sentence**: "According to CoinGlass, in the past 24 hours, 335,872 traders liquidated. Total liquidations were $2.85B. The largest observed liquidation order was on Hyperliquid – BTC-USD, valued at $42.11M."
  5. A long/short breakdown bar (78.3% / 21.7%), the largest exchange share, and the largest single order.
  6. An Exchange Liquidations table and a **Live Liquidations** feed with a sound toggle.

**(c) Heatmap ([BTC](coinglass-heatmap-desktop.jpg)).**
- Model 1/2/3 and Pair/Coin switches, and a pair/exchange picker.
- A toolbar: Range "24 hour", Layout, Pan/Measure, **"● Updated 08:58"**, refresh and Screenshot.
- Lens, colour (Viridis) and intensity controls.
- The right rail is **"Key liquidation levels · From price"**. It has two lists: *Above · short liquidations* and *Below · long liquidations*. Each row shows the price level, a bar, the $ size and the **% distance from current price** (e.g. "55,919 · 90.7M · +6.68%"; "50,756 · 52.1M · −3.17%").
- "Market overview" shows Open liquidation levels 2.32B, with longs below price 18% and shorts above 82%.

**(d) Signed-out.** All data is open. "Liquidated in 24h" in Market overview shows "Sign in".

**(e) Event-first.** None. It is entirely market-state-first.

---

## Cross-platform summary

| | Nav model (desktop / phone) | Top-level count | Risk surfaced as | Signed-out treatment |
|---|---|---|---|---|
| Hyperliquid | top bar / hamburger + **3-tab bottom bar** | 8 / 3 | Liq. Price column; ticket liq price; account summary block | Full layout, N/A values, Connect replaces submit |
| Binance | top bar with dropdowns | 8 | **Margin Ratio panel** with gauge under ticket | "Log In or Register Now to trade"; coach-mark |
| Bybit | top bar with dropdowns | 9 | Ticket Value/Cost; P&L tab | "Please Log In or Sign Up first"; **Demo Trading** |
| Robinhood (Predict) | search bar + 20 category tabs / app banner + scrolling tabs | 20 categories | Payout if Yes is correct; Timeline | Browse all; gate only at ticket |
| Jupiter | **grouped left sidebar** / **6-tab bottom bar** + Chart/Trade pill | ~17 in 3 groups / 6 | Liq. Price column; positions on chart; **Insights "8% from liquidation"** | **Paste any wallet; demo personas; "Sample data"** |
| Drift | top bar + bell | 6 | **Account Health %** | Incident banner; actionable error toast |
| TradingView | top bar / hamburger | 5 | n/a (calendar) | Google sign-in sheet on phone |
| CoinGlass | stats ticker + top bar | 11 | Key liquidation levels by distance | Open data; "Sign in" in one cell |

## Patterns Brace should borrow

1. **A calendar row with an importance glyph and a live countdown in the row.** Row anatomy: time, flag, 3-bar importance, name, Actual / Forecast / Prior. The next release gets a red time chip and "Coming in 33:35" in place of the Actual value, and a red rule marks now. On the phone, Forecast and Prior collapse to "F:" / "P:" labels. For Brace's `/events` rows, put "your liq odds" where Actual goes until the print. *TradingView: [tradingview-calendar-desktop.jpg](tradingview-calendar-desktop.jpg), [tradingview-calendar-phone.jpg](tradingview-calendar-phone.jpg).*

2. **A week strip with per-day counts above the event list.** Seven day cards, each showing counts by type, with today highlighted. Brace's version would show "3 high-impact prints · 2 of your positions exposed" per day. *TradingView: [tradingview-calendar-desktop.jpg](tradingview-calendar-desktop.jpg).*

3. **Category chips plus a sub-category rail with counts.** A top row of chips with "Trending", "● Live" and "For You" ahead of the topics, and a left rail of macro sub-categories with counts (Fed Rates 27, Inflation 32, GDP 15, …). This maps directly onto Jobs / Fed / CPI / Earnings filters for Brace's Events and Prediction markets pages. *Jupiter Predict: [jupiter-predict-econ-desktop.jpg](jupiter-predict-econ-desktop.jpg); Robinhood: [robinhood-econ-desktop.jpg](robinhood-econ-desktop.jpg).*

4. **An event card that leads with the date and the leading outcome's %.** Robinhood's card is date, volume, title, leading outcome and %, then "+N contracts". Jupiter's card puts two outcomes, each with a price and **inline Yes/No**, so you can act without opening the event. For Brace: release time and countdown, the crowd's % for the leading outcome, your liq odds, and an inline **Neutralize** button. *[robinhood-econ-desktop.jpg](robinhood-econ-desktop.jpg), [jupiter-predict-econ-desktop.jpg](jupiter-predict-econ-desktop.jpg).*

5. **An event page with outcome legend, probability chart and contract list on the left, a sticky ticket on the right, and a Timeline.** The ticket states the payoff in one line ("Payout if Yes is correct"). The Timeline lists event day, when it resolves and when payout lands. Brace's `/e/[id]` and Neutralize ticket could use the same frame: "Covered if the print liquidates you", plus a timeline of print time, window close and settlement. *Robinhood: [robinhood-fed-event-desktop.jpg](robinhood-fed-event-desktop.jpg).*

6. **An Insights list that names the risk and offers the fix in one tap.** "Kamino borrow: **8% from liquidation**" (in red) sits next to Claim and Earn items, and the copy explains: "Flagged for you, one tap from the fix." There is also an opt-in weekly brief ("what needs you next"). This is the model for Brace's Today feed and Alerts: one line per exposed position ("SOL-PERP 20x: 31% liq odds through CPI") with Neutralize as the action. *Jupiter Portfolio: [jupiter-portfolio-desktop.jpg](jupiter-portfolio-desktop.jpg).*

7. **Signed-out onboarding: paste any wallet, or pick a demo persona, with a "Sample data" badge.** It is read-only, needs no connect, and has three persona chips. This fits Brace's `/w/[address]` and guided demo well. Personas could be "20x SOL degen", "Delta-neutral farmer" and "BTC swing". *Jupiter: [jupiter-portfolio-desktop.jpg](jupiter-portfolio-desktop.jpg).*

8. **A persistent account-health block next to the action.** Binance puts a Margin Ratio panel with a gauge under the ticket. Drift shows "Account Health 100.0%" with Maintenance Margin and Leverage. Hyperliquid has the Unified Account Summary. Brace's My risk and Neutralize screens should keep one always-visible "book health through the next print" block, in the same place on every screen. *[binance-futures-margin-desktop.jpg](binance-futures-margin-desktop.jpg), [drift-trade-desktop.jpg](drift-trade-desktop.jpg), [hyperliquid-trade-desktop.jpg](hyperliquid-trade-desktop.jpg).*

9. **Liq price as a standard column, plus "Positions on chart".** Every perp venue captured (Hyperliquid, Jupiter, Binance) puts Liq. Price in the positions table. Jupiter adds a toggle that draws positions on the chart. Brace's market chart should draw the position's liq line alongside the release markers it already plans, so the two can be read together. *[jupiter-perps-desktop.jpg](jupiter-perps-desktop.jpg), [hyperliquid-trade-desktop.jpg](hyperliquid-trade-desktop.jpg).*

10. **Key levels listed by % distance from price, split above and below.** Each row shows price, bar, $ size and ±% from current price. For Brace's Board, list "where leverage breaks" the same way: "Longs at 20x: liquidate at −4.3%, OI $12M". *CoinGlass: [coinglass-heatmap-desktop.jpg](coinglass-heatmap-desktop.jpg).*

11. **One generated sentence over the numbers.** "In the past 24 hours, 335,872 traders liquidated… largest order on Hyperliquid BTC-USD, $42.11M." TradingView's "Key facts today" does the same on the symbol page (page text). A Board or Today headline like "$X of Phoenix OI is one print from liquidation before Friday's NFP" would lead those pages. *CoinGlass: [coinglass-liquidations-desktop.jpg](coinglass-liquidations-desktop.jpg).*

12. **Countdown as a "Label / Countdown" header stat, plus a freshness stamp.** All three exchanges show "Funding / Countdown 0.0013% 00:43:06" in the market strip. CoinGlass shows "● Updated 08:58" and Hyperliquid and Binance footers show "Online" or "Stable connection". Brace's next-print pill should use the same format ("CPI / in 2h 14m"), and Board and Today should carry an "Updated hh:mm" stamp. *[hyperliquid-trade-desktop.jpg](hyperliquid-trade-desktop.jpg), [binance-futures-desktop.jpg](binance-futures-desktop.jpg), [coinglass-heatmap-desktop.jpg](coinglass-heatmap-desktop.jpg).*

13. **Phone: a few bottom tabs and a floating context switch.** Hyperliquid uses 3 tabs (Markets / Trade / Account). Jupiter uses 6 tabs plus a floating "Chart | Trade" pill above them. Brace's planned 4 tabs plus More sits in this range. Jupiter's floating pill suggests a floating **Neutralize** pill on phone position and event pages, so the action is never three screens down. *[hyperliquid-trade-phone.jpg](hyperliquid-trade-phone.jpg), [jupiter-perps-phone.jpg](jupiter-perps-phone.jpg).*

14. **Event odds embedded in the trade screen.** Jupiter puts a "Prediction Markets · View all" module under the perps ticket (SOL Live · 5m, Up 70% / Down 31%). Brace can do the same: a "Next print" module on market and position pages, with the crowd's odds and your liq odds. *[jupiter-perps-desktop.jpg](jupiter-perps-desktop.jpg).*

15. **Signed-out states keep the full layout.** Column headers stay visible, the empty line is specific ("No open positions yet", "Connect your wallet to see your trades"), and the primary button becomes Connect. Bybit adds a "Demo Trading" link, and Binance anchors a coach-mark to a changed control. *[hyperliquid-portfolio-desktop.jpg](hyperliquid-portfolio-desktop.jpg), [bybit-futures-desktop.jpg](bybit-futures-desktop.jpg), [binance-futures-desktop.jpg](binance-futures-desktop.jpg).*

*(memory, not captured here)* Polymarket's home is an event-card grid under category chips, with a % or Yes/No per card. Kalshi's market pages pair an outcome ladder with a chart. Both were unreachable from this network, so the Robinhood and Jupiter Predict captures stand in for them above.
