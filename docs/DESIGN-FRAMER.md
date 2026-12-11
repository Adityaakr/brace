# Design reference: the Nebulink Framer template

Brace's site and app are rebuilt on the Nebulink Framer template. The layout, type, colour, components and motion follow the template. The words, data, name, logo and imagery are Brace's own.

- **Template project:** `framer.com/projects/Nebulink-copy--bLcNg63jNSSacTvSbOAN-1y5lu`
- **Published site:** `nebulink.framer.website`
- **Measured on:** Dec 3–4 2026, from the published site.
- **Why not the project file:** the Framer MCP needs an OAuth sign-in this session could not complete. Every number below was measured from the rendered DOM and its computed styles, at 1440, 810 and 390 px wide.

Where to find the evidence:
- [framer-ref/](framer-ref/) holds the reference captures: home at desktop, tablet and phone, plus the pricing, integration and about pages.
- [framer-ref/compare/](framer-ref/compare/) holds side-by-side shots of the landing page, with the template on the left and Brace on the right.
- [screens/](screens/) has every Brace page at desktop and phone.

| | Desktop | Phone |
|---|---|---|
| Hero, first viewport | [landing-hero-desktop.jpg](framer-ref/compare/landing-hero-desktop.jpg) | [landing-hero-phone.jpg](framer-ref/compare/landing-hero-phone.jpg) |
| Whole page, section by section | [landing-full-desktop.jpg](framer-ref/compare/landing-full-desktop.jpg) | [landing-full-phone.jpg](framer-ref/compare/landing-full-phone.jpg) |

## What was kept and what was changed

**Kept from the template:**
- tokens, gradients and grain
- the type scale and tracking
- the floating pill nav
- the tag pills
- the hero with its light leaks and the dashboard over two soft pooled glows (no line on its top edge)
- the bento, the alternating feature rows, the three-up benefit cards and the integration "portal"
- the three plan cards with a highlighted middle card, the FAQ rows and the arrow-card carousel
- the split CTA and the four-part footer
- the section order and spacing

**Changed:**
- **Content.** Every word and number is Brace's. The landing hero dashboard, the strips, the coverage chips and the proof cards are live data from `lib/`. The one exception is the problem bento's spike chart, which is labelled illustrative.
- **Brand.** Nothing of Nebulink's appears in Brace: no name, logo, stock image or icon. The mark is new: square brackets around an event diamond, the diamond in the template's cyan-to-coral (since Dec 8 2026 the B mark, in the mark's white-to-violet), and the product is named Brace Markets (see [BRAND.md](BRAND.md)).
- **Fonts.** The template's two families are kept, because both are open source (see [Fonts](#fonts)).
- **Product pages.** The template has no app screens, so the product pages use its parts (tag pills, cards, buttons, stat tiles, tables) and its centred inner-page hero with light leaks.

## Tokens

All tokens live in `app/globals.css`: `:root` holds the dark theme and `:root[data-theme="light"]` overrides the colours for light. The values below are dark's, as of the Solana retune on Dec 12 2026; light's are in [Light and dark](#light-and-dark-dec-12-2026).

| Token | Value | Template use | Brace use |
|---|---|---|---|
| `--bg` | `#0d0c10` (template `#0e0e0e`, with a faint violet cast) | page | page |
| `--surface` / `--surface-2` / `--surface-3` | `#16151a` / `#1d1c22` / `#2a2930` | card fills, rules | same, plus table rows and seg tracks |
| `--text` | `#fff` | headings | headings, figures |
| `--text-2` | `rgb(255 255 255 / .64)` | body copy | body copy |
| `--text-3` | `rgb(255 255 255 / .5)` (was .42, under AA) | captions | captions, axis labels |
| `--line` / `--line-strong` | lilac `#ebe6ff` at 8% / 14% | hairlines | hairlines, card borders |
| `--violet` (`--accent`, `--brand`) | `#9945ff`, Solana purple (`--sol-purple`) | (template: cyan accent) | the one accent: fills, rails, selected states, left light leak |
| `--lavender` (`--accent-hi`, `--brand-ink`) | `#c39dff` | (template: cyan text) | accent text: links, hovers, live text, plan chip text |
| `--lilac` | `#e6d9ff` | (template: peach) | "Next" states, glows, the brightest highlight |
| `--accent-deep` | `#241a3d` | (template: `#054645` teal) | plan chip fill, icon tiles |
| `--focus` | `#3fe0d0`, Solana teal | | focus rings (`--ring`) |
| `--amber` | alias of `--watch` | right-hand light leak | watch band only |

`--accent-rgb`, `--lilac-rgb`, `--calm-rgb` and `--danger-rgb` hold the same colours as channels, for washes: `rgb(var(--accent-rgb) / 0.3)`. The template's `--cyan`, `--cyan-hi`, `--coral`, `--peach`, `--teal` and `--teal-deep` remain only as aliases onto this palette; new code uses the names above.

The risk ramp maps the template's palette onto liquidation odds:

| Band | Colour |
|---|---|
| calm | green `#58cf6e` |
| watch | amber `#eb9f2d` |
| danger | coral `#ff8b73` |
| critical | `#ff5b61` |

Direction uses green `#58cf6e` (`--up`) for up and `#ff6b6b` for down. Data never takes the brand colours: up is a grass green (hue 131), not Solana's mint `#14f195` (hue 155).

Calendar categories carry one hue each (`--cat-*` in `app/globals.css`), set by `data-cat` on a `.tag`: the name in its hue on a 13% wash of it. They sit at one lightness, and none is the risk ramp's coral or red, so a category never reads as a warning.

| Category | Token | Colour |
|---|---|---|
| Rates & central banks | `--cat-rates` | `#7fb2ff` |
| Inflation | `--cat-inflation` | `#eb9f2d` |
| Jobs & growth | `--cat-jobs-growth` | `#b5d96a` |
| Treasury supply | `--cat-supply` | `#5fd4c8` |
| Earnings | `--cat-earnings` | `#b69cff` |
| Crypto | `--cat-crypto` | `#7fe3a8` |
| Market hours | `--cat-hours` | white at 60% |
| Commodities | `--cat-commodities` | `#c9b38f` |
| Politics | `--cat-politics` | `#ff9fc0` |
| Sports | `--cat-sports` | `#ffc48a` |

### Gradients

| Token | Value | Where |
|---|---|---|
| `--grad-brand` | `linear-gradient(90deg, #ffffff, #e6dfff 45%, #a48dff)`, the mark's gradient | primary button (dark label), the few highlight bars |
| `--grad-pill` | `linear-gradient(180deg, #4f4d58, #222127)` | secondary button |
| `--grad-nav` | `linear-gradient(180deg, #19181e, #07070a)` | nav pill, dropdowns |
| `--grad-tag` | `linear-gradient(204deg, #222127, #0d0c10)` | tag pills, next-print chip |
| `--grad-card` | `linear-gradient(204deg, #1d1c22 -12%, #16151a)` | cards |
| `--grad-text` | white to `#ddd4ff` | page-head titles |
| `--grad-word` | white, `#ebe6ff`, `#a993ff` | the one emphasised word, key numbers (`.serif`) |

**Grain.** The template lays an SVG `feTurbulence` noise over its cards.
- `--noise` is that grain at full strength, used on landing cards.
- `--noise-soft` is the same grain at about a third of the strength, used on large in-app cards. At full strength, a 900 px wallet card turns grey.

### Radii

| Token | Value | Where |
|---|---|---|
| `--radius` | 20 px | landing cards, FAQ rows, bento wrapper |
| `--radius-card` | 14 px | every in-app card: `.box`, `.panel`, `.card` |
| `--radius-sm` | 12 px | icon tiles |
| `--radius-xs` | 8 px | chips |
| `--radius-pill` | 62 px | buttons |

The nav pill is 88 px, the dashboard is 22 px and the coverage container is 32 px.

## Fonts

| Role | Template | Brace | Licence |
|---|---|---|---|
| Headings, figures, numerals | Inter Tight 600 / 500 | Inter Tight, via `next/font/google`, preloaded | SIL Open Font License 1.1 |
| Body | Archivo 400 / 500 | Archivo, via `next/font/google`, `preload: false` | SIL Open Font License 1.1 |
| Landing headline (the hero h1 only) | — | Geist, one variable file via `next/font/google` with `preload: false` (next/font attaches a preload to every route; the h1 paints first in next/font's metric-matched Arial fallback, and only the landing ever fetches the file). 700 for "Stay leveraged.", 600 for the line under it, tracked −0.035em. Chosen Dec 9, 2026 over Inter Tight and Manrope, rendered in the real hero; it replaced Newsreader, which the captain rejected | SIL Open Font License 1.1 |

All three families are OFL, which allows self-hosting and web use. `next/font` self-hosts them from the app's own origin, so nothing loads from Google at runtime.

The old faces were removed: Instrument Sans, Instrument Serif and JetBrains Mono. Numerals now use Inter Tight's tabular figures (`.num`).

## Type scale

Sizes are font size / line height in px, with tracking in brackets.

| Style | ≥ 1440 | 810–1439 | < 810 | Notes |
|---|---|---|---|---|
| h1 (hero) | 76 / 77.5 (−2.66) | 60 | 40 (60 from 600 px; under 390 px it shrinks with the screen) | Geist 700 then 600, sentence case on the landing; the second line is one row from 900 px and breaks after the verb below that |
| h2 (section) | 64 / 76.8 (−1.5) | 48 | 32 | |
| h3 (CTA) | 56 | 44 | 28 | |
| h4 (feature row) | 48 / 57.6 | 40 | 32 | |
| h6 (card title) | 24 / 33.6 | 20 | 18 | Inter Tight 500 |
| body | 16 / 27.2 | 16 | 16 | Archivo, `rgb(255 255 255 / .6)` |
| tag | 14 | 14 | 13 | Archivo 500 |

## Breakpoints and grid

The template has three breakpoints: ≥ 1440, 810–1439 and < 810. Brace adds two of its own for the app:
- 1024: wallet card grid, and the header links replace the phone tab bar

| | Value |
|---|---|
| Page width | `--page` 1240 px |
| Gutter, phone | 20 px |
| Gutter, tablet | 40 px |
| Gutter, desktop | 100 px |
| Section rhythm | 120–160 px desktop, 80 px phone |

## Components

| Component | Template measurements | Brace class |
|---|---|---|
| Nav pill | 745 × 67 at top 24, radius 88, padding 8 8 8 13, gap 72, `--grad-nav` | `SiteHeader.module.css` `.pill`; landing fixed (`.mHeader`), app sticky (`.aHeader`) |
| Tag pill | sparkle chip + label, `--grad-tag`, 1 px inner line | `.eyebrow` (`[data-center]` centres) |
| Primary button | height 55, radius 62, brand gradient, dark label, arrow | `.btn.btn-primary.btn-lg` |
| Secondary button | graphite pill gradient, white label | `.btn` |
| Card | `--grad-card` + grain, radius 20, 1 px line | `.card`, `.panel` |
| Stat tile | separate tiles with grain | `.stats` / `.stat` |
| Plan chip | `#221c3a` fill, lavender text, radius 6 | `.chip[data-tone=accent]` |
| FAQ row | 1000 wide, 74 tall, radius 20, gap 20 | `landing.module.css` `.faq` |
| Footer | brand + blurb, three link columns, newsletter field, legal row | `SiteFooter` |
| Inner-page hero | centred tag, h1 with gradient words, violet and lavender light leaks | `.page-head` |

## Landing: section by section

The copy follows "Brace landing page copy" in page order. Square-bracket values in that doc are live here; a missing value drops its sentence rather than showing a stand-in.

| # | Template section | Template layout (1440) | Brace section | Brace content |
|---|---|---|---|---|
| 1 | Hero | tag, h1, sub, two buttons; light leaks 854 × 863 at ±44°, opacity .1, blur 100 | Hero | top bar (next event, countdown, events in 8 days), "Stay leveraged." then "~~Survive~~ Hedge all the news." (a marker mark drawn through "Survive", then the verb and the rest flip through other phrasings: `.strike` / `.flip-slot` in `app/motion.css`, `HeroHeadline.tsx`), the subline, a live line with SOL's 20x liq odds through the next event against a quiet afternoon. The h1 is Brace's one headline (`app/_lib/headline.ts`), also the page title, the meta and social descriptions' lead, the OG card and the footer line. Under the buttons, the "Built on" and "Odds from" logo rows |
| 2 | Dashboard | 1188 wide, radius 22, `0 -31px 266px -9px` violet / lilac glows (the template's 4 px glow line is not used) | Live dashboard | SOL / BTC / ETH marks and Phoenix open interest, SOL's hourly chart with events marked, next events, most at risk |
| — | — | — | Live strips | "Live from Phoenix · updated Ns ago" and "What the crowd expects"; a failing crowd source reads "Source unavailable" |
| 3 | Features bento | 2 × 2, 514 / 638 cards (11 / 14 of 25 columns), gap 16, wrapper radius 20 | Why events matter | four sourced numbers ($200M, $716M, $1.11B, ~$150B), each with its sources linked inline, and a live SOL 20x demo card |
| — | — | — | Markets, Events | top eight perps with "Under 1% up to Nx". Events: one grain card for the live week (seven New York days, each with its events as impact-coloured pills or "Quiet", today ringed in violet; dots on phones), then the next six events with a date tile, impact and category, countdown, ET and local time, and the Phoenix perps each moves (classes by name, single markets with their logos). Below it, the seven event types as icon cards with peak impact and "Can move" chips, and a full-calendar card that completes the 4 × 2 grid (2 up from 640, one column on phones with icon, name and impact on one line) |
| — | — | — | The next events, priced | up to three high-impact events (one per kind) as grain cards: impact and category, countdown, the crowd's question and headline with source and volume ("No prediction market prices this one" when none does, "Source unavailable" when stale), markets moved and their open interest, and the top three markets with typical move and 20x liq odds in band colours. Three up from 1100, two up with the third spanning from 760, one column on phones. Hidden when no event is ahead |
| 4 | Infrastructure rows | container radius 32, rows of 400 text + 625 × 648 visual, gap 56, alternating | How it works | four steps with Live / Next status (Timeout is Next until it runs on mainnet), then "Try it in 60 seconds" |
| — | — | — | Inside the app | three app screens (event page, SOL market chart, liquidation board) as 2x crops through `next/image`, lazy. Two up from 760, with the board's wide table on a full-width card so its columns stay legible |
| — | — | — | Liq odds, explained | the leverage slider on the live ladder, the four-part build, the model footnote |
| — | — | — | The whole venue | the venue scan for the next release: traders, positions, their open interest and the part above 25% liq odds as stat tiles; expected liquidations against a quiet window; open interest in four odds bands with bars; scan age and Solana slot. Hidden when there is no scan, it is over a day old, or nothing it priced is still ahead |
| — | — | — | Why Solana, Self-custody, Data sources | four cards each, in the self-custody card style. Data sources: grain cards, each line with the publisher's official mark on a 34 px tile linked to its site (marks and sources in `app/_components/landing/brands.ts`); trading, crowd odds and the model three up, the calendar's six lines spanning the row below |
| 5 | Benefits | 3 × 400 × 400 cards | Who it's for | daily perp traders, new to leverage, wallets and venues (API) |
| 9 | Testimonials | arrow cards and slide | Proof | four live cards (Phoenix totals, the accuracy record, the 60-day calendar, crowd odds; a card whose live value is missing is left out), then "Who's asking for this": six grain cards quoting public sources on the problem, each with a real image (the person's own public photo or the organisation's official mark, self-hosted), who, role, source, date and a link (`app/_components/landing/references.ts`, record in [PROOF-REFERENCES.md](PROOF-REFERENCES.md)). Three up from 1100, two from 680, one on phones |
| — | — | — | Roadmap | a dated changelog in three cards (Live, Next, Later). Live lists the newest day open, each line with a check, a link into the app and its commit; older days fold into one disclosure, so Live stands about as tall as Next and Later beside it (they stay in view, sticky, while it is open). Next and Later rows carry a clock or calendar icon, a note with the commit that shipped part of it, and a target chip that drops under the line in a narrow card. No status dots: the Live chip wears the Brace star |
| 8 | FAQ | 1000-wide rows | FAQ | nine questions |
| 10 | CTA | h3 56 + panel 614 × 476 | CTA | "Trade the next event with your eyes open.", Start trading + Open the app, most at risk live |
| 11 | Footer | 4 parts | Footer | Trade, Events, Proof, Project and the legal line. There is no notes list: every sourced figure links its source inline, and the full record is in [PROOF-REFERENCES.md](PROOF-REFERENCES.md) |

## Product pages

Every app route uses the same system: the sticky pill nav, the centred `.page-head`, grain cards, pill buttons and tag pills. Phones get a floating tab bar with the same five sections as the header (Today, Events, Markets, My risk, Proof). The section structure and the page layouts are in [PRODUCT-IA.md](PRODUCT-IA.md).

| Page | What changed beyond the restyle |
|---|---|
| Today | The next-print hero card with countdown and odds, a prediction-market card, the week's slate and Phoenix movers in the template's card language. The hero's "How it moves your markets" block is a 2 × 2 grid of tight market cards. Each card has the logo, symbol and price, the typical move as a ± band around zero, and the liq odds at 5x, 10x or 20x as the lead number in band colour, with a four-step meter and its word. The leverage toggle is a radio segmented control that needs no JavaScript. A separate violet-hairline summary panel holds the count and open interest of every market the event moves, with Event details. On phones the cards stack, and the summary's two figures sit side by side above a full-width button |
| Events | The fixture list: one grain card for the next two weeks: four stat cards (high-impact events by name, the busiest day, the riskiest event as one link, what touches your book), then two week rows of seven days with weekends narrowed. Each day is a heat fill in four steps (Quiet, Light, Busy, Heavy, with a legend) glowing from the tile's foot, its top two events with ET time and impact bars, and its high-impact count. Today is named and on a full violet hairline, the picked day on a stronger violet ring, never an edge stripe. Picking a day lists only that day (`?day=`) with a chip that clears it. Phones get a seven-column heat calendar naming only high-impact prints. Then the next high-impact event as a featured card (countdown, one-line read, crowd with its 24 h move, past releases, open interest riding in, the markets it moves), then category pills, a High impact toggle and a 5x/10x/20x/Max segmented control over a day-grouped list. Each row is a `<details>`: time and impact bars, title with the crowd or forecast under it, the two markets it moves most, the worst liq odds at the chosen leverage in band colours, and a countdown. It opens into the analysis, rendered on first open. The cards above `/markets` (Events moving these markets) carry the same parts: one-line read, crowd with sparkline, past releases, open interest, and three perps at 20x |
| Markets | Every Phoenix perp in one table with stat tiles and per-market next release and odds |
| Trade event deck | Three cards of one height above the Phoenix market. **Event:** impact, kicker with Alert me and Event page, title, ET date and the source's mark, a big countdown, four stats in one hairline frame, then a Long/Short × leverage heat table in the risk ramp with a band legend. The ticket's leverage is always a column, with a solid lavender header and a ringed column; its own side's cell is outlined. Under it, "What this means" holds three clamped lines: your position against the typical move and the safe line, what is expected, and Phoenix open interest riding in with the part above 25% liq odds. **Crowd:** the lead outcome as a big gradient figure with its 24 h move and week sparkline, the other outcomes as bars, other venues as logo chips, and the price targets as chips with odds fills (the one nearest your liquidation ringed coral). A market with no price-target ladder shows the lead's week as a chart instead. **Next 14 days:** aligned columns (impact, event, in, liq odds at your leverage) and a foot with the high-impact count, the riskiest event and open interest at risk. Picking an event swaps the cards with `.swap`. Phones swipe the three cards, keep the numbers, and leave the release note to the event page |
| Predictions | A five-tile strip (questions, traded, last 24 h, venues, read). The next high-impact question as a violet-hairline lead card that has no dead space: outcome bars beside the week's odds chart (Polymarket history), traded / 24 h / on-the-book tiles, every venue side by side as tiles, the perps its event moves as a table at a 5x/10x/20x/Max radio toggle (`:has`, no JavaScript), and how it resolves (event, source, rules in a `<details>`). Beside it, "Why a perp trader reads this": the three reads as icon cards, then "Resolving next" grouped by resolve minute with one countdown per time, three questions each (most traded) and "+N more", and the venue note as a footnote. On wide screens the panel takes the card's height and its list scrolls under a fade. Below, every question as one row (venue marks, title and topic, favourite's odds bar, 24 h change, week sparkline, volume, two perps at 20x, resolve time) that opens into every outcome, each venue's price, the event, and Open / Event page / Trade / Ask about this. Topic chips with counts, search and sort switch with view transitions where the browser has them; rows carry a transition name only during their own switch, so route changes still move the page as one. Motion is the shared primitives: strip and depth figures roll (`<Ticker>`), bars `.fill`, the steps and rows `.stagger` on scroll, the streamed chart and the toggled odds `.swap` in, venue tiles `.lift`, chips `.press` |
| My risk / wallet | A next-up hero, the slate, per-position cards with the liq bar and odds, and scenarios |
| Neutralize ticket | A decision in one dialog: the risk (odds now, distance to liquidation against the 3σ move), the four plays as cards with honest status and one Recommended, before → after, a cut/print/restore timeline, Advanced closed, and one pinned action bar. Centred modal on desktop, bottom sheet on phones |
| Board | New: **live leverage heat** between snapshots. For the largest markets it shows the next release and the liq odds at 5x/10x/20x long and short, plus the highest leverage under 1% liq odds. |
| Receipts / receipt | State chips (awaiting snapshot, settled, not tracked) on grain rows |
| Accuracy | Stat tiles and the calibration chart |
| Alerts | New: three explainer cards (before not after, only past your line, one tap to act) and the live slate of when pings would go out |
| Guided tour | A ringed spotlight and a card in the template's dark glass |

## No edge stripes

Cards never carry a coloured bar on one edge (left, top or bottom) to signal side, impact, category or selection. Selected and today states use a full hairline in violet at 30–55% with a faint violet tint; impact and side live in the existing chips and labels. That includes a gradient hairline along a card's top edge: the template's 4 px glow line over the dashboard, and the cyan-to-peach line that the hero, deck, featured event, event head and app header carried, are gone (`--grad-line` is deleted). A card is framed by one even hairline on all four sides.

## Motion

| Template | Brace |
|---|---|
| Spring appear: `translateY(100px)`, `translateX(±150px)` or `scale(.7)` | `.reveal`, `.reveal-left`, `.reveal-right`, `.reveal-scale`, on CSS `animation-timeline: view()` |
| Hero dashboard rises from y 200 | The landing hero's entrance: `.enter` steps (tag, live line, buttons, logos one by one, then the dashboard from 56 px). The headline's "Stay leveraged." and "Survive" and its paragraph paint still, because they are the LCP; the strike and the flipping words are separate boxes that animate after first paint |
| Nav drops in | `nav-in` keyframes |

All scroll motion sits behind `@supports (animation-timeline: view())` and `prefers-reduced-motion: no-preference`, so it is off for anyone who asks for less motion. It ships no JavaScript, except on the landing: there `<RevealOnce>` plays each reveal once on entry instead of scrubbing it with the scroll, because a reveal that slides back out on the way up reads as the page jiggling.

### Shared motion primitives

Every shared animation lives in one file, `app/motion.css`, with two small components in `app/_components/motion/`. Reuse these instead of writing new keyframes in a page's module.

| Primitive | Use it for | How |
|---|---|---|
| Route change | moving between sections | `app/template.tsx` wraps every page in React's `<ViewTransition>`: the old page fades up and out in 90 ms on a fast-start curve, and the new one starts at 50 ms and rises 14 px into place over 300 ms. That is close to sequenced: a crossfade of two pages of text reads as noise, and a full gap flashes an empty page. It runs on client navigations only. The first load, a `router.refresh()` and a move inside one section (`/trade/SOL` → `/trade/BTC`) never animate, so LCP and the terminal's sockets are untouched |
| `.stagger` | a grid of cards | Put it on the grid. Each child rides the `view()` timeline with its entry pushed back by its index (up to 12 steps), so the grid fills in card by card as it scrolls up. Use it instead of `.reveal` on a grid, not on top of it |
| `<Ticker value="$164.7M" />` | a headline figure | It renders odometer digits, one 0–9 strip per digit. `on="load"` rolls on first paint in CSS only, for figures above the fold. `on="view"` (the default) zeroes a figure that is off screen at hydration and rolls it when it scrolls in. A live re-read rolls from the old digits to the new ones. Pass the server-formatted string: `textContent` stays the true figure, for copy, find, screen readers and tests. Do not use it on a price that ticks every second |
| `<Countdown>` | every countdown | Each digit is keyed on its place and value, so only the digits that change drop in. The separators stay still |
| `.fill` / `.fill-y` | a bar or meter whose `width` is its value | It scales from zero as it scrolls in, and glides when the value changes. It is not for a control the reader drags, such as the leverage slider |
| `<ViewTransition key={filter} enter="swap-in" exit="swap-out" default="none">` | a list that a filter link replaces on the same route | The old list fades out fast and the new one rises in. It runs in navigations only. The `/events` list uses it |
| `.swap` | client-side tab content | Key the element on the tab and add the class only after the reader picks a tab, so first paint never waits on it. `/markets` uses it on the table body |
| `a.card`, `a.box`, `a.panel`, `.lift` | a card that is a link | On hover it lifts 3 px and the hairline brightens; on press it scales to 0.985. It uses the `translate` and `scale` properties, so it composes with a reveal's `transform` |
| `.press` | any other tappable element | It scales to 0.985 on press. `a.chip`, `button.chip` and segmented-control items press in on their own |
| `.shimmer` | a skeleton block | A light band sweeps across it, and only the band's `transform` animates. An empty streaming fallback marked `aria-busy="true"` gets the shimmer with no extra markup |
| `<dialog>` | every dialog and sheet | The entrance is the dialog's own. The exit is shared: the dialog and its backdrop fade and drop 10 px before leaving the top layer |
| `.toast-in` | a confirmation that appears after an action | Key it on the message, so each new message pops in |
| `.enter` with `.e1`…`.e8` | a page's opening sequence | Each piece fades in and rises 14 px (`--enter-y`), one 80 ms step after the last. `.enter-each` on a row steps its children 45 ms apart (set `--k` on each). Leave the largest text out: Chrome reports a text paint under a running transform or fade only when the animation ends, so animating the headline moves LCP to the animation's last frame |
| `[data-reveal-once]` with `<RevealOnce />` | a marketing page with many reveals | Mark the page root and render `<RevealOnce />` inside it. Its `.reveal*`, `.stagger` children, `.fill` bars and module bars stop following the scroll. After hydration, what starts below the fold waits off screen and plays a short entrance the first time it comes into view, never again. With no JavaScript, or with reduced motion, everything simply shows. The landing uses it |
| `.strike`, `.flip-slot` | a word crossed out and replaced, then words that roll through phrasings (the landing headline) | `.strike` with `data-word` holds the struck word: its text is the receded look, `::before` lays a fresh copy over it that fades, and `.strike-mark` wipes a drawn mark in (the window and its content slide opposite ways, so only the reveal moves). A `.flip-slot` holds a hidden `.flip-size` sizer (its first word, so a flip never changes the layout) and the words that show over it, in a window clipped to the line above and below (never at the sides): `.flip-out` lifts the old word out and fades it in the first 45% of the flip, then `.flip-in` rises the new one into place, so the two are never on screen together, and nothing rotates or scales; `.flip-land` is the first arrival, with `--flip-delay`. `.flip-glide` pieces ease to the translate the page sets to re-centre the line. With reduced motion the end state shows and the page does not flip |
| `.sheen` | a primary call to action | A soft band of light crosses the button once per hover. Only the band's `transform` moves |

The rules of the layer:
- Only `transform`, `opacity`, `translate` and `scale` animate, plus `width` on a `.fill` bar when a live value changes.
- Nothing loops except live indicators and skeletons.
- Nothing holds back first paint.
- Under `prefers-reduced-motion: reduce`, the global rule in `globals.css` cuts every animation and transition to 1 ms, and the route and scroll layers are off.

Static screenshots are taken with reduced motion on, so every section is visible.

## Light and dark (Dec 12 2026)

Brace has two themes again. The template had one; from Dec 4 to Dec 12 2026 the site was dark only.

- **Which theme.** The system preference, unless the reader picked the other one with the header's sun/moon button (`app/_components/ThemeToggle.tsx`, in both headers). A choice is stored (`localStorage["brace-theme"]`) only when it differs from the system, so flipping back follows the system again, including later system changes. Another open tab follows a change.
- **No flash.** `THEME_SCRIPT` (`app/_lib/theme.ts`, about 330 bytes) runs inline in `<head>` and sets `data-theme` on `<html>` before the body is parsed. There is no cookie and no server read, so every route's shell stays static. `<html>` ships `data-theme="dark"` for readers without JS. `e2e/theme.spec.ts` records the theme at the moment `<body>` is created and asserts it is already the right one.
- **Tokens only.** The light block in `app/globals.css` overrides colour tokens and nothing else. Module CSS names no colours: white and black tints are `rgb(var(--ink-rgb) / a)` and `rgb(var(--shade-rgb) / calc(a * var(--shade-k)))`, so a hairline or hover tint is text-coloured in either theme and a shadow drops to a third of its weight on light. Grounds for dense UI are `--panel`, `--panel-2`, `--pop-bg`, `--well` and `--glass-base`; labels on filled controls are `--on-up`, `--on-down`, `--on-accent` and `--on-brand`.
- **Light values.** Page `#f5f5f9`, cards `#ffffff`, `--surface-2` `#f1f0f6`, `--surface-3` `#e4e2ec`, text `#15131c` at 100/70/62%. Accent text `#7a2fe0`, highlight `#5b21b6`, focus `#0a8f9c`. Up and calm `#137a3a`, down `#c42a36`, watch `#9a5600`, danger `#b93d0b`, critical `#b91c28`. The grain texture is off (it is white).
- **Where CSS cannot reach.** The trade chart (`chartTheme.ts`) reads `--chart-*`, `--up`, `--down` and friends from the page, and recolours the canvas in place on a theme change. Crowd-odds lines use `--series-*` as CSS `stroke`. The mark's gradient reads `--mark-*`. Privy's sign-in sheet opens in the theme in force when Privy first loads. OG cards and the embeddable card are documents of their own: OG cards stay dark, and the embed takes `?theme=light`.
- **Contrast.** `app/_lib/theme.test.ts` computes WCAG 2.x contrast from the tokens themselves for both themes, flattening translucent colours onto the surface underneath. Every text token (text, secondary, faint, accent, highlight, the risk ramp, up and down, every calendar category) is at least 4.5:1 on `--bg`, `--surface` and `--surface-2`. Secondary and faint text are at least 4.5:1 on `--surface-3`, and risk text is at least 4.5:1 on its own tinted cell. Filled-control labels and the primary button's dark label are at least 4.5:1 across the whole gradient, and the focus ring is at least 3:1. Lowest values: light faint text 4.70:1 on `--surface-3`, dark faint text 4.77:1 on `--surface-3`, and the light focus ring 3.02:1 on `--surface-3`.

## Solana tone (Dec 12 2026)

The accent palette was retuned from the logo's violet to Solana's colours: purple `#9945ff`, blue `#5aa8f5`, teal `#2ed3c6` and green `#14f195` (`--sol-*`).

- **Accent and active states:** purple (`--violet`, with `#c39dff` and `#7a2fe0` as the text tints for dark and light).
- **Focus rings:** teal, so a focused control never reads as a selected one.
- **Gradients:** the primary button is the sweep from purple through blue to green (`--grad-brand`, tinted so its dark label stays at AA: 6.1:1 at the purple end). `--grad-sol` is the full-strength sweep, used for rules and highlight bars. The emphasised headline word, the strike under "Survive" and the landing's icon strokes use the same sweep.
- **Light leaks:** purple on the left, teal on the right.
- **Neutrals stay calm:** greys with a faint violet cast. Data never takes a brand colour. Up and calm moved from `#44d39a`, which has the same hue as Solana's mint, to a grass green: `#58cf6e` on dark and `#137a3a` on light. `theme.test.ts` keeps them at least 10° of hue from the brand green and more than 90° from down.
- **Not changed:** the logo mark's own colours and the static icons (`pnpm brand`), venue marks, and the landing's dated tour images. On light, Privy's white mark is inverted to ink and Solflare's yellow is deepened.

## Logo palette (Dec 8 2026)

The cyan-to-coral template accent was replaced with the colours of the Brace Markets mark (`app/_lib/brand.ts`, `public/brand/mark.svg`): white, lilac `#ebe6ff` and violet `#8b6cff`. It is one accent and one highlight. The gradient appears only on primary buttons, active tab rules and a few highlight bars or numbers. Surfaces stay near-black with a faint violet cast, and the light leaks are violet and lavender.

- **Where it lives.** The tokens are in `app/globals.css` `:root` (table above). Component modules use only tokens; `grep -rE '#40f1f0|64 241 240' app lib` finds nothing. The few literal copies for places CSS cannot reach (OG cards in `app/_og/frame.tsx`, the widget in `app/_lib/embed.ts`, the lightweight-charts colours in `app/trade/_components/Chart.tsx`, the Privy modal accent, the alert e-mail button, the `theme-color` meta) use the same values.
- **Data keeps its colours.** Up, calm and Buy were green `#44d39a` (`#58cf6e` since Dec 12; see [Solana tone](#solana-tone-dec-12-2026)). Down is `#ff6b6b`, watch is amber, danger is coral and critical is red. Venue logos and calendar categories are unchanged.
- **Contrast (WCAG 2.x, on `--bg`), as of Dec 8.** Lavender text 10.6:1, violet 5.2:1 (4.9:1 on `--surface`), green 9.6:1 on `--surface`, the dark label on the gradient's violet end 7.3:1, and the focus ring `#a28bff` above the 3:1 needed for non-text.
- **Not changed.** The landing's tour images (`public/landing/*.jpg`) are dated screenshots of the Dec 4 app and still show the old cyan.
- **Checked.** `pnpm check`, the Playwright suite (`e2e/dialogs.spec.ts` asserts the violet focus rule), and before/after screenshots of landing, app, trade, portfolio and the Brace AI panel at 1440×900 and Pixel 7, taken locally and on bracemarkets.com after the deploy.
