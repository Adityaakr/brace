
# Game day for your whole book: startup brief
2026-12-02 · 

## The pitch
Brace (working name) is the event risk desk for leveraged traders: every scheduled event that can move your positions, the market's odds that it liquidates you, and one button to take that risk off.
Headlines say traders "brace" for the Fed every month, yet no trading screen gives them a way to do it. A position shows a liquidation price and says nothing about the chance of getting there. Prediction markets now price that chance, and nobody has put it next to the position.
The product is built on one number, liq odds: the market-implied probability that a given event liquidates a given position. The weekly slate of events, the three plays behind the Neutralize button and the receipt after each event all exist to show that number and let the trader change it.
Question
Short answer
Who is it for
Active perp traders first. Prediction market traders get the same screen for their outcome tokens.
Where does it start
Macro days (Fed, CPI, jobs) for Phoenix perp traders, inside the Solana wallets they already use.
How does it earn
Builder fees on protective orders, a take on hedge premiums, then licensing the engine to wallets and venues.
Why now
Perps and prediction markets reached the same rails in the last 12 months. No product joins them at the level of a single position.
What is the long game
Become the place where event risk on leveraged positions is priced and transferred, on any venue.

## The problem
Scheduled events are when leveraged positions die fastest, and the trader's screen prices none of it.
Losses bunch up in minutes. October's CPI print on November 10 came in at 0.4% against a 0.3% forecast. About $200M of leveraged longs were liquidated within five minutes (BeInCrypto), and $716M of futures positions within 24 hours (FXStreet, citing Coinglass).

Retail pays for it. A study of Hyperliquid found that front-end traders, mostly retail, lost $1.11B through fees, forced exits and voluntary trades (Jia, Moallemi, Wang and Zeng). The same paper puts forced liquidations across crypto derivatives near $150B in 2025.

The risk is already priced, just somewhere else. Kalshi lists hourly price ladders, monthly "how low will it get" markets and Fed decision contracts. Prediction markets traded $137.0B in the 30 days to November 8 (DeFi Rate).

Hedging is manual. A trader who wants cover opens a second app, finds the right contract, sizes it by hand and remembers to unwind it. Almost nobody does.

The gap in one line: a position shows where it gets liquidated, and nothing shows how likely that is before Wednesday at 2pm.

## The first user
The first paying user is an active perp trader with a $1,000 to $50,000 account who holds positions through macro prints at 10x or more.
What they do today:
Watch an economic calendar in one tab and their positions in another.

Cut or close by hand before the print, or hope.

Set a price stop, which an ordinary wick can trigger. Phoenix's own stops fire on mark price only (docs).

A few hedge with event contracts by hand. Brace automates that habit.

Two more groups use the same screen:
Small wallet traders. A Hyperdash study of six consumer apps found typical deposits of $30 to $60 per wallet on five of them (Odaily). They get the number and the near-free timeout. They will not pay for cover, but they are why a wallet wants this embedded.

Prediction market traders. They hold outcome tokens on sports, elections and macro, and want live positions by event with cash-out rules. That is the game-day screen in Solana's Request for Startups.

## The product
Brace is four surfaces around one number.
1. The slate. The week as a fixture list: Fed, CPI, jobs, earnings, NFL Sunday. Each row shows the countdown, the live odds, the positions it will move, and your status: exposed, on timeout, hedged or floored. It works read-only for any wallet address, with no login.
2. Liq odds. Tap an event to see what it does to you. Example copy, using the model in the math section: "Fed decision, Wednesday 2:00pm ET. A 25 bp hike is priced at 95%. Your SOL long at 20x has liq odds of 9% through the event, against 0.1% for the same 90 minutes on a quiet day." Under it sits a scenario table: each outcome, the expected move, your PnL and your remaining margin.
3. Neutralize. One button, three priced plays. Each ticket shows its cost, what you keep if you are right, your worst case, and your liq odds afterwards.
Play
What it does
Cost
Best when
Timeout
Cuts leverage for a window around the event, then restores the position
Trading fees only
Instant prints: CPI, jobs, the Fed
Hedge
Buys the outcome that pays if the event goes against you
A small premium
One outcome is the danger and you want to keep full size
Floor
Buys a ladder of price contracts that caps your loss until expiry
The largest premium
You want a hard cap whatever the cause
Plays run on a trigger you choose: the clock (five minutes before the print), the outcome (restore only if the Fed does what was priced) or the odds (cut if a larger hike passes 15%).
4. The receipt. After every event: what happened, what your play cost, what it saved, and how the liq odds Brace quoted compared with what happened across all tracked wallets. It is shareable, and the public calibration record is how the number earns trust.
Outcome tokens get the same screen with plays suited to bets: cash out, hedge the other side, or an odds stop that sells if your side falls below a line.
What changed from the first sketch. "Event stop" became "Timeout" as the lead play. An odds trigger cannot beat the price on an instant print, because the perp reprices in the same second. A clock trigger can, and it costs almost nothing. Odds triggers stay for slow events and for outcome tokens, where they are the natural stop.

## The math behind Neutralize
Liq odds are the probability that price touches your liquidation level before the window ends, read from market prices wherever they exist.
How the number is built:
Liquidation level. On Phoenix's SOL market, maintenance margin is half of initial margin, and initial margin comes from the top leverage tier of 25x (margin math). On those rules a SOL long at 20x is liquidated about 3.1% below entry, and at 10x about 8.2%.

Price distribution. Kalshi's hourly ladders give the market's probability for each strike. Where no ladder exists, fall back to realized volatility plus the asset's history on past prints, and label the result as modeled.

Touch, not finish. Liquidation happens on the path, so the engine prices a touch of the level, which is roughly double the chance of finishing below it. Kalshi's monthly "how low" contracts price a touch directly for Bitcoin.

Event share. Compare the window that holds the event with the same window without it.

Model assumptions: SOL at 70% annual volatility, and a print that adds a jump with a 1.8% standard deviation. That jump is scaled from the finding that one CPI print in four moves Bitcoin more than 1.4% within the hour, with SOL assumed to move 1.5 times as far. With fatter tails the 15x figure rises to 3.4% and 10x to 0.7%.
The model makes two things plain. The print matters most in its own hour, which is why the default play is a short timeout. And over a full day high leverage is dangerous with or without news: the same 20x long has liq odds of about 43% on Fed day and 40% on a quiet one.
What each play costs. Example: a $10,000 SOL long at 20x, so $500 of margin and a $306 loss at liquidation.
Play
Setup
Cost
What you get
Timeout
Cut to 5x for the window, then restore
$5.25 in Phoenix taker fees, or $12.75 at Solflare's in-wallet rate
Liq odds in the window fall to about zero. You sit out three quarters of the move while it is on
Hedge
500 contracts on a hike larger than 25 bp, at 4 cents
$21.34 with Kalshi's fee
$500 if the shock outcome lands. Nothing on an ordinary wick
Floor
Price ladder from 1% to 3.06% below entry, expiring at 5pm ET
$42.70 with fees
Up to $206 at expiry, which cuts the worst case from $306 to about $143
For prints, the timeout wins on cost by a wide margin, and the ticket should say so. Hedges and floors are for traders who refuse to cut size.
One catch on the floor: a ladder pays at expiry, so a wick that liquidates you and then recovers pays nothing. Two fixes are a keeper that sells the ladder as it gains and tops up margin, and touch contracts where they are listed.

## Under the hood
Reads are public, pricing runs off-chain, and the only step that touches a trader's account is enforced by a program.
Positions. Phoenix trader state lives on-chain and is served by a public API, so the slate works for any address before a wallet connects.

Odds. Kalshi publishes market data on-chain through Pyth, and DFlow turns Kalshi contracts into ordinary tokens. Quotes need no identity check; buys do (DFlow).

Plays. Phoenix's native stops trigger on mark price only. Brace adds the triggers it lacks: clock, outcome and odds. A small program stores the play and is the only party allowed to act on it.

Keepers. Anyone can execute a play once its condition is true, for a tip. The program rejects the transaction otherwise.

Fallback. If Phoenix's delegate permissions turn out too broad, use pre-signed transactions in which a guard instruction checks the condition before the order. The guarantee is the same and nothing is delegated.

## Why now, and why Solana
Both halves of this product reached one chain within the last year, and every large venue is now racing to hold both.
The rails met. DFlow began tokenizing Kalshi markets on Solana on December 1, 2025 (Solana). Phoenix perps and Kalshi markets now sit in the same Solflare wallet.

Venues are converging, positions are not. Kalshi launched perps in May 2026 (Sacra), Polymarket launched its own (KuCoin), and Hyperliquid switched on outcome markets on May 2 (Galaxy). Galaxy describes the direction as "trade everything from one account". Nobody has joined the two at the level of one position.

The odds are deep enough to use. Kalshi holds 76% of the $137.0B traded in 30 days (DeFi Rate), and it publishes its market data on-chain through Pyth (Pyth).

The ecosystem asked for it. Solana's Request for Startups lists a game-day mode for prediction markets and a push to grow Solana's share of perps.

Why Solana in particular:
Outcome contracts are ordinary tokens, so a hedge sits in the same wallet as the perp.

A condition and an order fit in one atomic transaction, which is what makes a trustless play possible.

Wallets are the distribution, and Solflare already carries both rails.

## Who else is close
Nobody ships a position-aware event screen with automated plays today, but the idea is in the air and the window is short.
Who
What they have
What is missing
Phoenix
Price-triggered stops and take-profits; earnings dates in its market data
Clock, outcome or odds triggers; any link to prediction markets
Solflare
Phoenix perps and Kalshi markets in one wallet
The two tabs do not know about each other
Hyperliquid builders
Perps and outcome contracts in one margin account. An October CoinMarketMan post proposed a perp-outcome hedging engine and named no team that had built one
Nothing shipped that I could find; no event calendar, no liq odds
Kalshi
Perps and event contracts for US users in one regulated account
No position-level hedging product that I could find
JTX and Leap
New consumer trading apps on Solana. JTX plans perps and prediction markets; Leap pitches trading discipline
Neither is built around events
Liquidation dashboards
Market-wide liquidation levels and heatmaps
Levels, not probabilities, and no action
The hard part is not the idea. It is being first with a number people trust and a button that works, then getting embedded before a venue ships a basic version.

## Business model
Revenue starts with builder fees on protective orders, then a take on premiums, then licensing.
Line
How it works
What has to be true
Builder fee on plays
Phoenix's Flight codes let a builder add a fee in basis points to routed orders (docs). A timeout is two orders
Traders run plays through Brace instead of by hand
Take on premiums
A small markup on hedge and floor tickets
Enough accounts above $1,000 want to keep size through events
Pro subscription
Custom rules, alerts, more venues
A core of daily users
Engine licence
Wallets and venues embed liq odds and plays for a revenue share
One embed partner signs
Underwriting, later
Brace or partner market makers write liquidation cover directly
A public record of calibrated odds
Honest arithmetic on the first line: a timeout on a $10,000 position at 20x routes $15,000 of volume. At a 2 bp builder fee that is $3.00. A thousand such traders running six plays a month is $18,000 a month.
That is why one venue is not enough. Phoenix showed about $41M of open interest on December 1. Hyperliquid ended September with $16.8B (The Block) and still held about $6.5B in mid-November after a sell-off (CoinStats). The plan below covers how Brace follows traders to other venues.
Two reference points for the upside: Hyperliquid's builder codes had paid $90.7M to builders on $274.9B of volume when I checked earlier in this research, and TradFi buffer funds hold over $85B across more than 470 funds (InvestmentNews). People pay for order flow tools, and they pay for a defined worst case.

## Go to market
Start with one venue, one kind of event and one free number, then let the calendar do the marketing.
Wedge: macro days on Phoenix. The Fed, CPI and jobs give about 30 scheduled moments a year when every perp trader has the same question at the same time.

Free number first. Liq odds for any wallet, no login. The plays sit one tap away.

The public board. Before each event, publish the aggregate: how much open interest carries liq odds above 25% into the print. Media run liquidation stories after the fact. This is the same story before it happens.

Receipts as proof. After each event, publish predicted against realized. Calibration is the brand.

Embed. Offer the engine to Solflare and Phoenix as a module inside their own perps screens. A trader who survives the print keeps trading.

Widen the events. Earnings on stock perps (Phoenix already tags the dates), then sports for outcome tokens, then token unlocks and governance votes.

Widen the venues. Read-only coverage of Hyperliquid accounts next, since positions there are public too, with hedges still settling on Solana.

What each partner gets:
Partner
Their gain
Phoenix
Fewer blown accounts and more routed volume
Solflare
One screen that joins its two trading tabs
World and Kalshi
A new class of buyer: hedgers with real exposure, not only speculators

## Risks and open questions
Six things could kill this, and the first three can be tested this week.
Risk
Why it matters
Test or answer
Thin books on the hedge leg
Some of Kalshi's hourly SOL markets show a few hundred dollars of volume (example)
Quote sizes from live depth. Lead with Bitcoin, where ladders and monthly lows are busier. Keep timeout as the default
Delegate scope on Phoenix
The plays program must be able to place only the order in the play, nothing else
Test on mainnet with a small account. Fallback: pre-signed transactions with a guard instruction
Basis risk
A hedge on the decision does not cover a move caused by the statement or the press conference
Say so on the ticket. Offer the floor as the choice that does not depend on the cause
Access rules
Kalshi contracts through DFlow must be blocked in the US and 50 other jurisdictions, including the UK, Canada, France, Australia and Singapore (DFlow). India is not named, which is not the same as cleared. Buys need an identity check
Liq odds and timeouts need none of this. Get legal advice before marketing the hedge leg in any country
Platform risk
Phoenix or a wallet ships a basic version
Be the embedded module, not a rival app. Win on calibration data
Demand for protection
Insurance products have a poor record in crypto
The number is free and the timeout nearly so, which removes the purchase decision. Measure plays per event
Still open after this research:
Which Kalshi markets Pyth carries on Solana today, and how fast they update.

Whether DFlow lists every price ladder and monthly-low market, or a subset. Its public data endpoint did not answer my request.

How Phoenix sets margin for isolated subaccounts. The margin page covers cross accounts only.

Whether World's catalog and quotes can be reached without a partnership.

Trademark and domain check on the name. Alternates: Gameday, which matches the Foundation's request by name, and Pitwall.

## Plan
Ship the number by Friday's jobs report and the timeout by the deadline, then let judging week be the live test.
Through judging week (times in ET, with IST in brackets)
When
Event
What should be live
Fri Dec 4, 8:30am (19:00 IST)
November jobs report (BLS)
Read-only slate and liq odds for any Phoenix wallet. First public board before the print, first receipt after
Tue Dec 8, 4:00pm (Wed 02:30 IST)
Submissions close
Timeout on mainnet with real fills. Hedge and floor tickets quoting. A 60-second video cut from Friday's receipt
Wed Dec 9, 2:00pm (Thu 00:30 IST)
Fed decision. A 25 bp hike trades near 95 cents; a larger hike and a hold near 4 cents each (Robinhood, December 2)
Plays posted publicly a day ahead. Timeouts fire on the clock. Receipt within the hour
Wed Dec 9, after the close
Broadcom earnings, tagged in Phoenix's own market data
Earnings timeout on the AVGO perp
Thu Dec 10, 8:30am (19:00 IST)
November CPI (BLS)
Same loop, second receipt, calibration tally starts
Thu Dec 10 to Mon Dec 14
NFL Week 14
Outcome tokens on the slate by game, with cash-out rules
Tue Dec 15
Judging ends
Three receipts and a calibration record to point at
The hackathon only accepts work built inside its window, so all of this is new code, with any open-source parts disclosed.
After the hackathon (targets are placeholders to argue with)
Horizon
Goal
Proof
30 days
Brace runs on every macro print and one embed conversation becomes a pilot
200 wallets with at least one play; quoted liq odds within a few points of realized
90 days
Earnings and sports on the slate, read-only Hyperliquid, premium tickets live where cleared
$5M a month routed through plays; one signed embed
12 months
Engine licensed to wallets and venues; first underwritten liquidation cover
Revenue from at least three lines of the model

## Sources
Opened for this brief on December 2, 2026:
Phoenix docs: stops and take-profits, margin math, liquidations, builder codes. Market data for SOL, BTC and AVGO

DFlow: compliance and geo-blocking

Robinhood board for the December Fed decision

CoinMarketMan on what Hyperliquid builders should ship

Found by search and read as excerpts only: BeInCrypto, FXStreet, the Jia et al. abstract, DeFi Rate, Galaxy, Sacra, KuCoin, Pyth, Fortune, Crypto Briefing, The Block, InvestmentNews, Odaily, the BLS schedule, the Kalshi market pages and Solana's DFlow post. Each is linked where it is used.
Carried over from earlier in this research, where the links were given in chat: Phoenix open interest on December 1, Hyperliquid builder-code totals, the one-in-four CPI finding behind the model's jump size, and the hackathon rules and dates.
The model: 400,000 simulated paths per case, run for this brief. Its assumptions are listed under the chart.
