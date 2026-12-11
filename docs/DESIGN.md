# Brace design

How Brace looks and why. This covers three things:

1. The quality bar, taken from the captain's earlier products.
2. What made the first Brace read as generated.
3. The system the app now uses.

Screens of every page are in [`docs/screens/`](screens/), and the tokens live in [`app/globals.css`](../app/globals.css).

> **Dec 4 2026: the visual system is now the Nebulink Framer template.** See [DESIGN-FRAMER.md](DESIGN-FRAMER.md) for tokens, type, components, motion and the section map.
>
> **What changed:**
> - Inter Tight and Archivo replace Instrument Sans, Instrument Serif and JetBrains Mono.
> - Cyan, coral and amber replace the monochrome palette. Since Dec 8 2026 the accent is the logo's violet instead of cyan and coral; see [DESIGN-FRAMER.md](DESIGN-FRAMER.md#logo-palette-dec-8-2026).
> - The sidebar shell became a floating pill nav, with a tab bar on phones.
> - The light theme was dropped. It came back on Dec 12 2026, with a header toggle and a palette tuned to Solana's colours; see [DESIGN-FRAMER.md](DESIGN-FRAMER.md#light-and-dark-dec-12-2026).
>
> **What still holds:** §1, §2 and §4 (the bar, the lessons, the information architecture), and the rules in §3 that are not about colour or type.

## 1. The bar: what makes the reference sites feel made

These notes come from [roster.finance](https://roster.finance), [useaccord.tech](https://useaccord.tech), [fanout](https://fanout-three.vercel.app) and [adibuilds.in](https://www.adibuilds.in). They were taken from screenshots at 1440×900 and from each project's source.

**Type chosen on purpose, not inherited.**

| Site | Text | Numbers |
|---|---|---|
| Roster | Space Grotesk (display) | A mono |
| Accord | Host Grotesk | JetBrains Mono |
| Fanout | Host Grotesk | (none noted) |
| Portfolio | Satoshi | (none noted) |

None uses the framework's default face. Monospace appears only where a column of figures has to line up.

**Two-tone headlines, no highlighted word.**
- Accord: "The private deal room and control plane / *for agent-to-agent commerce.*"
- Fanout: "One key for open models. / *Only hosts that pass inspection.*"

In both, the second clause is set in a lighter grey; there are no gradients, underlines or coloured words. Roster's hero is a single plain sentence.

**The product is the hero.** Each site shows its real product near the top:

| Site | What sits near the top |
|---|---|
| Roster | Its live markets table, directly under the fold: real marks, a depth bar per row, a search box |
| Accord | A screenshot of the actual deal room, with a link to a real testnet agreement |
| Fanout | An inspection table, labelled "Example, not real results" |

**Restraint in colour.**
- The interface is monochrome, and the primary button is ink (light on dark).
- A single accent marks state: Fanout's periwinkle dot, Accord's NEAR green used only as the partner mark.
- Green and red appear only for change (Roster).

**Rows and hairlines, not cards.**
- Dense tables with 44–64px rows and sentence-case column heads.
- A thin bar in the cell when magnitude matters (Roster's depth).
- One divider between sections.

**Honesty in place.** The caveat sits next to the claim it qualifies, in plain words:

| Site | Caveat |
|---|---|
| Roster | "Contracts can expire worthless. Maximum loss is the premium plus fees." |
| Accord | "Accord builds on these networks and services; it does not claim a partnership." |
| Fanout | "Fanout is not live yet. This page describes it as it will work at launch." |

**Narrative navigation.** The header anchors follow the story (The problem · How it works · …), with one "Open the app" button on the right. The portfolio goes further still: a single column, coloured links, and dates aligned right.

## 2. What made the first Brace look generated

From the pre-redesign app (brace-beta.vercel.app, Dec 3), plus the research report's UX pass (§7.4):

| Pattern | Where | Fixed by |
|---|---|---|
| Geist and Geist Mono, the framework's defaults | everywhere | Instrument Sans, Instrument Serif italic (one word), JetBrains Mono (figures only) |
| Lime CTA with a hot-pink underline on one headline word | landing | ink primary button; two-tone grey headline |
| Six saturated colours (`#C8FF3D`, `#FF3D6E`, `#FF7A45`, `#5CC8AE`, `#F2C14E`, `#FF5C7A`) | wallet, landing | graphite neutrals, one violet accent; the heat ramp only on liq odds |
| Faint grid background, radial glows, a pulsing pill | landing | removed; motion only where data changes |
| Uppercase, letter-spaced mono eyebrow on every section and stat | all pages | sentence-case labels; one small accent rule |
| "How it works 01/02/03" cards, cards inside cards | landing, wallet | numbered steps, each showing a small piece of the real UI; panels with hairline rows |
| A dashed "MODELED" badge on roughly ten elements per page | wallet | once per section, method one tap away |
| Empty data presented as data: "$0.00 · 0 positions", "0 positions scored" over an empty chart | board, accuracy | "Snapshot pending" with a countdown; a 2026 backtest until the first live receipt |
| A past event labelled "Upcoming" (Nov 10 CPI on Dec 3) | accuracy | states come from the clock: "Upcoming", "In the window", "Scored", or "Not tracked" when no snapshot was taken |
| The action three screens down on a phone, below a 2×2 grid ("Margin: Isolated", "Updated: sample") | wallet | one facts line; Neutralize inside the headline card |
| CPI, jobs and the Fed only | everywhere | all 115 Phoenix markets, earnings, a Kalshi board for rates, inflation, jobs, crypto and game day |

The "before" screenshots are in the redesign scratch folder. The current pages are in `docs/screens/`.

## 3. Direction: an event desk, quiet until something is about to print

Brace is a calendar for leveraged traders. Most of the time nothing is happening, and the UI should stay out of the way. Then a release approaches, and the one number that matters should be the loudest thing on screen. So the system is graphite and ink, with colour reserved for risk.

### Colour

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` / `--surface` / `--surface-2` | `#0a0a0b` / `#121214` / `#18181b` | `#f6f6f3` / white / `#efefeb` | Page, panels, hovered rows |
| `--line` / `--line-strong` | 7.5% / 13% white | 8% / 14% black | Hairlines, panel borders |
| `--text` / `-2` / `-3` | `#f1f1ee` / `#a3a3a8` / `#707077` | ink / grey / grey | Three tones; a headline's second clause uses `-2`'s family |
| `--brand` | ink | ink | Primary buttons only |
| `--accent` | `#9d93ff` | `#5446e0` | Live state, focus, "now" lines, the active nav item |
| `--calm` `--watch` `--danger` `--critical` | `#5bbf8e` `#e6b54a` `#f5803e` `#f0545c` | darker equivalents | Liq odds bands only, always next to a word or number |
| `--up` / `--down` | calm / critical | | Price change and PnL |

### Type

- **Instrument Sans** for all text. It has a width axis, and display sizes run at `font-stretch` 90–95% with tight tracking.
- **Instrument Serif italic** for at most one word on a page.
- **JetBrains Mono** for figures, times and tickers, so columns align and countdowns don't jitter.

The scale is fluid (`--t-h1` 40→84px, `--t-h2` 26→40px on marketing sections, 20→26px in the app, body 15px, small 13.5px).

### Components

All of these are in `globals.css` and are shared by every page:

- `.page-head`: eyebrow, a two-tone h1, and a lede.
- `.panel` with `.panel-head`: a product frame with a hairline header.
- `.stats` / `.stat`: a stat strip, one row of facts.
- `.seg`: segmented control, active via `aria-current`.
- `.table`: dense rows, numbers right-aligned in mono.
- `.chip` with `data-band` / `data-tone`.
- `.btn`, `.btn-primary`, `.btn-lg` and `.btn .arrow`.
- `.filter`, `.live-dot` and `.eyebrow`.

Product-specific pieces:
- `Brand`: braces with a level line.
- `Icon`: a 1.5px line set.
- `MarketLogo`.
- `EventChart`: hourly mark with release markers and liq lines; server SVG, no client JS.
- `PnlChart`: cumulative PnL as server SVG, green above zero and red below.
- `MarketsTable`, `RiskMatrix`, `FundsButtons`: the markets table, positions × events, and the deposit / withdraw / transfer dialog.

### Shell

| Area | What it holds |
|---|---|
| Header | Brand · Trade, Markets, Events, Portfolio, Proof · search (`/`) · next-event pill with countdown · alerts bell · Sign in / account menu |
| Category bar | Crypto, Stocks, FX, Commodities, Macro, Rates, Earnings, Crypto events, Sports |
| Status bar | Online dot, venue, "modeled odds, not advice", Docs, API, Accuracy, Terms, Privacy, Source |
| Phone | A bottom tab bar: Home, Markets, Trade, Events, Portfolio |

The landing page has its own narrative header and hides the product chrome with `:has()`. As a result, no route needs the pathname to choose a layout, and every shell is prerendered.

### Motion

Motion is used only where data changes:
- countdowns;
- the live ticker, which stops under `prefers-reduced-motion`;
- a single `rise` on load.

### Rules this app holds itself to

These are the research report's §7.3 rules, as applied. The one departure is the accent. The report suggests Ramp's lime or Phoenix's orange, but lime was the old Brace's CTA and orange sits inside the risk ramp (`--danger`). Violet is the one hue that can't be read as a risk level.

1. Every number is real. The home hero, markets, portfolio and board read live sources; there is no demo wallet or sample data anywhere. A signed-out visitor sees live public data and a Sign in button.
2. One accent. The heat ramp appears only on liq odds; green and red only on change.
3. Short headlines with two tones of grey, and no highlighted word.
4. At most one small label above a heading; section titles in sentence case.
5. No boxes inside boxes and no numbered cards. Rows, hairlines and columns at a row height of 44px or more.
6. Every modeled number says how it was made, once per section, with the inputs one tap away.
7. Never present an empty state as data. A pending snapshot says when it will land; an unscored release says why.
8. The action that removes the risk is on the first phone screen.
9. Sources are named under every table, with the endpoint.
10. Pages work without client JavaScript wherever they can. Charts are server SVG; the only client islands are the filter, countdowns, nav, search, the markets table, auth, the funds dialog and the trade terminal.

## 4. Information architecture

This follows the research report's §8 (information architecture) and §7.2's ranked engagement features. Built here: the Today feed, a Neutralize action on every risky row, the who's-exposed board, receipts, crowd odds per event, event history on each market's chart, and a calibration page that shows the 2026 backtest until live entries exist. Screens for each row are in `docs/screens/`, named `<page>-<desktop|phone>.jpg`.

| Section | Route | What it answers | Data |
|---|---|---|---|
| Home | `/` | What moves next, what the crowd thinks, and which markets it puts at risk | Calendar, crowd odds, Phoenix stats, Brace's odds model |
| Trade | `/trade/[market]` | Trade one market with the next release on the chart and liq odds on the ticket | Phoenix REST and WebSocket, odds model |
| Events | `/events`, `/e/[id]` | What lands in the next two weeks, what the crowd and forecasters expect, how far it moved markets before, and what it does to a position at your leverage | `lib/calendar`, crowd odds and Polymarket price history, past reactions (`lib/reactions`, Binance spot), venue scan, Brace's odds model |
| Markets | `/markets`, `/markets/[symbol]` | All 115 perps: price, OI, funding, safe leverage, next release; a chart with releases marked | Phoenix stats + candles, Brace's odds model |
| Portfolio | `/portfolio`, `/w/[address]` | Equity, PnL, positions with next-event odds, event risk, balances, history; deposit, withdraw, transfer | Phoenix trader state and trader history endpoints |
| Neutralize | `/w/[address]/n/[pos]` | Timeout, Shield, Hedge and Floor, priced | Phoenix, the Timeout program, quotes |
| Board | `/board` | How much Phoenix OI is one print from liquidation, and where leverage breaks into the next print (live, between snapshots) | Pre-print snapshot (Blob); Phoenix stats and Brace's odds model |
| Receipts | `/receipts`, `/r/[id]` | What was quoted, and what happened | Receipts pipeline |
| Accuracy | `/calibration` | Does 10% mean 10%? | Live tally; the 2026 backtest until then |
| Alerts | `/alerts` | A heads-up before the print, and when the next pings would go out | Web push, email, Telegram; the slate |

**Owned elsewhere.** The odds sources and the calendar beyond the slate belong to brace-data (Polymarket, Hyperliquid and Kalshi behind one interface), as do multi-venue positions and prediction positions. The UI reads them through `app/_lib/catalog.ts` and `app/_lib/data.ts`, so swapping a source does not touch pages.

**Licence.** Kalshi's terms restrict public display of its data without written consent, and the captain dropped it (Dec 8 2026). `KALSHI_PUBLIC_DISPLAY` (`kalshiPublicDisplay()` in `lib/crowd/config.ts`) is now off unless set to `1`, so:

- the Kalshi board page is gone (`/markets/predictions` redirects to `/predictions`), and so is its Markets tab and the market page's Kalshi card;
- no page, chip, source list, AI answer, receipt or doc names Kalshi as a source;
- crowd odds come from Jupiter, Polymarket and Hyperliquid.

No Kalshi request is made while the switch is off.
