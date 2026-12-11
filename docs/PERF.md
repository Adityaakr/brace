# Performance log

Each section is owned by one part of the build. Numbers are from `pnpm bench`
on an Apple-silicon laptop (Node 22), unless stated.

## Odds engine (lib/odds) — brace-core

**Hot path:** liq odds for every position × every event on `/w/[address]`
(a 20-position wallet across a 5-event slate = 100 position-event pairs, each
needing the event window and the quiet window).

| Method | per position-event | 100 pairs | Notes |
|---|---|---|---|
| Baseline: Monte Carlo, 200k paths, 1-minute steps + Brownian bridge (the brief's method) | 652 ms | 65 s | 1.5 MB heap churn per call; would block a server render for a minute |
| Baseline: Monte Carlo, 20k paths | 57 ms | 5.7 s | ±0.2 pt standard error at 9.6% |
| **Semi-analytic (shipped)**: closed-form first passage + images density + Simpson over the release jump | **0.14 ms** | **14 ms** | continuous monitoring, abs error < 1e-5 vs a 16× finer grid across 500 cases |
| Semi-analytic, coarse 48×16 grid | 0.037 ms | 3.7 ms | kept as an option; not needed |
| Quiet window (pure closed form) | 0.0002 ms | 0.02 ms | |

Speed-up versus the brief's Monte Carlo: **~4,700×** per call, with no
sampling noise. The engine allocates nothing per call (no arrays), so memory is
flat; it is synchronous and pure, so it runs in a server component (no client
JS) and never touches the browser main thread.

**Accuracy redesign (found while benchmarking).** The first version used
Gauss–Hermite quadrature for the jump. It was exact for crypto, but for FX
(8% vol, where the print is ~10× the 30-minute diffusion) the integrand is
nearly a step and Gauss–Hermite was off by up to 5 points (43% vs 30%). The
shipped version integrates the post-release landing point with Simpson on the
intersection of the jump and diffusion supports, so the narrower scale sets
the step. Worst absolute error over a 500-case grid (vol 5–150%, jump
0.05–6%, distance 0.1–30%, both sides): 8.5e-6.

**Acceptance (brief):** SOL long, C/N = 1/20, m = 2% → distance 3.061%,
liq odds 9.69% with the release vs 0.070% quiet (brief: ~9.4% / ~0.06%;
validation 400k-path run: 9.64% / 0.068%).

## Wallet data flow (/w/[address], lib/phoenix) — brace-core

**Upstream calls per wallet page.**

| Design | Calls to Phoenix | Bytes | Notes |
|---|---|---|---|
| Naive: markets list + trader state + a mark-price call per position, every request | 1 + 1 + N (16 for the 14-position wallet) | ~260 KB | 245 KB markets payload re-downloaded and re-parsed per view |
| **Shipped, cold instance** | 2 (markets, state) | ~259 KB | markets fetched once per 10 min per instance |
| **Shipped, warm instance** | **1** (state) | **0.5–14 KB** | mark = `positionValue / size` from the state's margin block, so no price calls |
| **Shipped, same wallet within 15 s** | **0** | 0 | per-wallet memo with in-flight dedupe: reloads and OG-image renders share one call |

Retries: 408/429/5xx with jittered backoff and `Retry-After`. Phoenix returned
429 while we probed by hand, so the cache matters for rate limits, not only
latency. Prerendered shells never call Phoenix (earnings rows are
request-scoped), so a Phoenix outage cannot block a static page.

**CPU per wallet page** (`pnpm bench`, `lib/phoenix/phoenix.bench.ts`):

| Step | p50 |
|---|---|
| `JSON.parse` + `parseTraderState`, 14-position cross wallet (13.5 KB) | 0.032 ms |
| `parseMarkets` (per 10 min; 18-market fixture) | 0.002 ms |
| `buildWalletView`: 14 positions × 3 events, every liq odds + quiet odds | 0.08 ms |

The engine is cheap for far-from-liquidation positions automatically: when
the liquidation level is many jump-widths away, the post-release integral's
support is empty and is skipped, so a diversified cross book prices in well
under a millisecond.

**Measured end to end** (local `next start`, live Phoenix): first request for
the 14-position wallet 2.9 s (cold markets + state + render); repeat within
15 s 17 ms TTFB+body. Production (Vercel, iad1): 0.58 s for the same wallet.

**Page weight.** The 14-position wallet page was 336 KB of HTML (each
event's position cards serialised twice, as HTML and RSC flight data). After
the UI pass that renders only the selected event server-side, production
serves it at **144 KB** (Dec 3, measured with curl).

### Public API (/api/v1) — brace-core

Every route answers from the same per-instance memos as the pages, and sends
`Cache-Control: public, s-maxage=…, stale-while-revalidate=…` so Vercel's CDN
absorbs repeats. Production, Dec 3, curl from India (TTFB + body):

| Route | CDN TTL / SWR | Miss | Hit | Phoenix calls on a hit |
|---|---|---|---|---|
| `/api/v1/odds?symbol=SOL&side=long&leverage=20` | 300 s / 1 h | 0.82 s | 0.34 s | 0 |
| `/api/v1/wallet/{14-position wallet}` | 15 s / 60 s | 0.53 s | 0.34 s | 0 |
| `/api/v1/events` | 60 s / 10 min | 0.99 s | — | 0 |

Hits are network round trip only (the ~0.34 s is the India→iad1 path). A miss
on `/odds` costs one closed-form quote plus 2 × `distanceForOdds` bisections
(p50 6.6 ms, p95 6.8 ms CPU, measured over 200 quotes) and, at most once per 10 minutes, the markets
list. Per-IP rate limits (60/min wallet, 120/min odds) protect Phoenix from an
embed that forgets to cache.

**Market board** (`/api/v1/markets`, `lib/phoenix/board.ts`): one Phoenix call
for all stats (44 KB, 15 s cache) plus the cached markets list. Event risk for
115 markets × (4 leverages × 2 sides + two 1%-leverage searches):

| | Engine calls / market | Cold build |
|---|---|---|
| Plain bisection for the 1% leverage (to 1e-7) | ~58 | 828 ms |
| Illinois search on log-odds, warm-started from the 8 tabulated points | ~18 | 324–380 ms |
| Warm (cached per market × event × tiers) | 0 | **0.27 ms** p50 |

The cold build runs in ≤ 8 ms slices that yield to the event loop, and
happens once per instance per change of a market's next event. Solver
accuracy vs exact bisection: worst 2.2e-4 relative in distance over 240
vol × jump × target cases, never above target.

**Venue risk scan** (`/api/v1/venue/risk`, local `next start`, live mainnet,
Dec 4 05:00 UTC): 128 owner wallets from the Global Trader Index, 614
positions, 3 events quoted, **113.9 s**, 168 Phoenix calls (35 retried after
429s; none failed). Runs after the response (`after()`), at most once per 15
minutes, one scan at a time across instances (write-then-verify store lock).
Request cost: one store read plus the cached stats call.

**Terminal market data:** candles cached per timeframe (1 s for 1s/5s bars up
to 60 s for 1h+) with open-ended windows aligned to the cache period, so N
viewers of "the last 500 1m bars" cost one upstream call per 10 s; trades 2 s;
book 1.5 s.

## Receipts loop (lib/receipts, /api/cron/receipts) — brace-receipts

**Hot path:** the pre-event snapshot. One run quotes every open position on
Phoenix: discover traders on-chain, read each wallet's state, quote the
positions the event moves, write one document. It runs from a cron with a
300 s budget, before a release that cannot be re-run.

### CPU (`pnpm bench`, recorded fixtures)

| Step | p50 |
|---|---|
| `decodeGtiTraderKeys` (167 traders, 28 KB account) | 0.027 ms |
| parse + normalise + quote 16 wallets (188 positions, 353 KB JSON) | 2.6 ms |
| `buildBoard` (720 positions) | 0.04 ms |
| `summarisePath` (90 one-minute bars) | 0.003 ms |
| `buildReceipt` (720 positions) | 0.20 ms |
| `scoreForecasts` (10,000 forecasts) | 0.16 ms |
| `summariseLadder` (KXSOLD, 300 strikes) | 0.05 ms |

Scaled to the live book (~120 wallets), quoting is about 15 ms. Time spent on
CPU is a rounding error; the run is bound by Phoenix's per-IP rate limit.

### Network (live mainnet, laptop, Dec 3 2026)

Live book: 167-170 trader accounts → 119-121 owner wallets, 85 holding
positions, $16.2M OI (722 positions; 608 of them moved by the jobs report).

| | Before (unthrottled, concurrency 8) | After, run 1 | After, run 2 (jobs, Dec 3) |
|---|---|---|---|
| Phoenix calls | 342 | 199 | 165 |
| of which retries | 223 | 80 | 42 |
| wallets failed (429 after 4 retries) | **33 / 119** | **0 / 119** | **0 / 121** |
| Total calls (Phoenix + Solana RPC + Kalshi) | 350 | 207 | 171 |
| Wall time | 71.6 s | 117 s | 113 s |
| Quote CPU (all positions) | 15 ms | 15 ms | 15 ms |
| Peak RSS (CLI) | 117 MB | 117 MB | 114 MB |

Phoenix allows a burst of about 20 requests and then about 1.5-2 per second
per IP, answering 429 with `Retry-After: 2`. Concurrency alone made the run
fast but incomplete: a quarter of the book missing is a broken receipt. The
fix is a token bucket per host (`HostLimiter`, 1.5/s with a burst of 12 for
Phoenix) that every request shares, and a 429 pauses the whole host for its
`Retry-After` instead of each worker retrying on its own.

**Production (Vercel Function, iad1, Dec 3 14:20 UTC):** a forced snapshot
for the Dec 4 jobs report through `POST /api/admin/receipts` quoted 604
positions across 85 wallets in **103.5 s with 170 calls** and one Blob write,
inside the 300 s function budget. Coverage went from
72% to 100% and calls fell 41-51%; the run is slower but finishes well inside
the 300 s budget and is stored in `snapshot.perf` every time, so production
timings are visible per event. The remaining retries come from other
processes sharing the same IP during the measurement.

Other reductions, measured per run:

| Change | Before | After |
|---|---|---|
| Mark prices | 1 call per wallet (`/markets/{sym}`) | 1 call (`/v1/markets/stats/latest`) |
| Owner lookup | full trader accounts (~10 KB each) | 32-byte `dataSlice`, 100 per RPC call: 2 calls, < 7 KB |
| Kalshi payload stored | full nested events (~1.2 MB) | summarised ladders (~6 KB) |
| Cron function trace | whole project (fs store traced `process.cwd()`) | 2.4 MB (`turbopackIgnore` on the dev-only fs path) |

### Storage writes

| Run | Writes | Reads |
|---|---|---|
| snapshot | 1 (`events/<id>/snapshot.json`, ~350 KB) | 1 (previous snapshot, for refresh and discovery fallback) |
| settle | 1 receipt + 1 tally | 1 list + 1 per settled receipt |
| idle tick | 0 | 1 per event in its snapshot range; 1 (the receipt, existence check) per event settled in the last 3 days. Before: also re-read the ~350 KB snapshot of every settled event on every tick |

Pages read through `"use cache"` with a 60 s revalidate and are re-tagged on
every write, so page views never add storage reads beyond one per minute per
event.

**Next:** decoding positions from Phoenix's on-chain Active Trader Buffer
would replace the ~120 per-wallet REST calls with 1-2 RPC calls and take the
run from ~2 minutes to a few seconds, at the cost of porting Phoenix's margin
math (the REST path gets Phoenix's own liquidation prices for free).

## Screens (app/) — brace-ui

**How measured.** `next build && next start` on an Apple-silicon laptop, then
`measure.mjs` (Playwright + Chrome DevTools Protocol): HTML is the median of
5 warm fetches; client JS is the bytes actually transferred (gzip); LCP is on
a 390×844 phone viewport with ~1.6 Mbps / 150 ms network and a 4× CPU
throttle. The real wallet is the 14-position cross-margin fixture owner
(`J7cQ…NbrH`), read live from Phoenix. Render CPU comes from `pnpm bench`
(`app/_lib/ui.bench.ts`).

**Route budget (shipped).**

| Route | HTML | HTML gz | Server, warm p50 | Client JS (gz) | CSS (gz) | LCP, 4G + 4× CPU |
|---|---|---|---|---|---|---|
| `/` | 59 KB | 9.2 KB | 15 ms | 148 KB | 11 KB | 580 ms |
| `/w/demo` | 111 KB | 16 KB | 15 ms | 148 KB | 11 KB | 790 ms |
| `/w/<14-position wallet>` | 160 KB | 19 KB | 13 ms | 148 KB | 11 KB | 800 ms |
| `/e/jobs-2026-12-04` | 43 KB | 8.4 KB | 8 ms | 148 KB | 11 KB | 580 ms |
| `/r/jobs-2026-12-04` | 43 KB | 7.5 KB | 7 ms | 150 KB | 11 KB | 660 ms |
| `/calibration` | 39 KB | 7.2 KB | 9 ms | 150 KB | 11 KB | 600 ms |

Client JS is the same on every route because almost all of it is the
framework. The React DOM and Next router chunks account for 118 of the
148 KB. Brace's own client code is three small islands:

- the shared countdown clock;
- the theme toggle;
- the share button and address form.

Everything else is a server component: odds, tables, the liquidation ruler,
the receipt path charts (server SVG) and the calibration diagram. Drawers are
native `<details>`, so they need no JS. The countdowns share one 1 Hz timer,
and it pauses when the tab is hidden.

**What changed and why (before → after).**

| Change | Before | After |
|---|---|---|
| Wallet page for a 14-position book: riskiest 6 as full cards, the rest as a compact table, scenarios for the top 3 | 319 KB HTML / 26 KB gz | **160 KB / 19 KB gz** (−50% raw) |
| Same page, server render | 19 ms | 13 ms |
| Six zoned dates per slate row: cache one `Intl.DateTimeFormat` per (zone, options) instead of building one per call | 0.108 ms per row | **0.003 ms** (36×) |
| CSS positions in `style` attributes rounded to 2 decimals (they ship twice: in the HTML and in the RSC payload) | `48.047304170254506%` | `48.05%` |
| Store reads (board, receipt, calibration) memoised for 30 s, with one in-flight promise per key | one Blob read per view | one per key per 30 s per instance |

**Render CPU** (`pnpm bench`, 14 positions × 3 events):

| Step | p50 |
|---|---|
| `buildWalletView` (every liq odds and quiet odds) | 0.10 ms |
| `renderToString` of the wallet body (slate, 14 cards and tables) | 2.8 ms |

The page itself is now the bottleneck, not the math. Upstream latency to
Phoenix (0.2–0.8 s cold) is behind Suspense: the shell and skeleton paint
first, and the cached prerendered shell means LCP never waits on Phoenix.

## Redesign (app/, design system and product shell) — brace-redesign

**How measured.** This uses the same method as the Screens section above (`measure.mjs`), with two changes:
- LCP is now the median of three cold loads;
- font bytes get their own column.

Settings:
- Phone viewport 390×844.
- Network at about 1.6 Mbps with 150 ms latency, and a 4× CPU throttle.
- Bytes are as transferred, gzip.
- Server time is the median of five warm fetches.

"Before" is `origin/main` at `44504cf` (Geist, no shell). It was built and started next to the redesign on the same laptop, on Dec 3 2026.

| Route | HTML gz | Client JS | CSS | Fonts | LCP |
|---|---|---|---|---|---|
| `/` | 9.4 → 26.3 KB | 156 → 153 KB | 13.3 → 19.1 KB | 52 → 112 KB | 616 → **600 ms** |
| `/w/demo` | 16.7 → 19.4 KB | 156 → 160 KB | 13.3 → 20.2 KB | 52 → 96 KB | 776 → 1000 ms |
| `/w/demo/n/SOL-1` (ticket) | 7.9 → 9.5 KB | 172 → 168 KB | 13.3 → 20.2 KB | 52 → 96 KB | 600 → **576 ms** |
| `/e/jobs-2026-12-04` | 10.9 → 14.0 KB | 156 → 154 KB | 13.3 → 20.2 KB | 52 → 96 KB | 616 → **604 ms** |
| `/r/cpi-2026-11-10` | 7.7 → 11.7 KB | 158 → 155 KB | 14.2 → 20.2 KB | 52 → 96 KB | 648 → 976 ms |
| `/calibration` | 10.1 → 12.1 KB | 158 → 154 KB | 14.2 → 21.2 KB | 52 → 96 KB | 608 → 1000 ms |

New routes, after only:

| Route | HTML gz | Client JS | CSS | Fonts | LCP |
|---|---|---|---|---|---|
| `/today` | 15.0 KB | 154 KB | 20.2 KB | 96 KB | 588 ms |
| `/events` | 13.5 KB | 154 KB | 20.2 KB | 96 KB | 580 ms |
| `/markets` (all Phoenix markets) | 41.0 KB | 154 KB | 20.2 KB | 96 KB | 648 ms |
| `/markets/SOL` (45 days hourly, server SVG) | 27.2 KB | 154 KB | 21.4 KB | 96 KB | 580 ms |
| `/markets/predictions` | 13.4 KB | 154 KB | 20.2 KB | 96 KB | 580 ms |
| `/risk` | 8.3 KB | 155 KB | 21.1 KB | 96 KB | 588 ms |
| `/board` | 7.9 KB | 155 KB | 21.1 KB | 96 KB | 580 ms |
| `/receipts` | 7.9 KB | 154 KB | 22.1 KB | 96 KB | 576 ms |
| `/alerts` | 7.4 KB | 158 KB | 22.1 KB | 56 KB | 580 ms |

**Reading it.**

*Client JS is flat.* The shell adds small client islands (the nav, the phone "More" sheet, the market filter and the tour). Removing the old client frame, which read the pathname to pick a layout, paid for them. Charts, the stat strips, the Kalshi board and the market table are all server-rendered.

*CSS grew by about 7 KB.* That is the shared component layer in `globals.css` (panels, stat strips, tables, segmented controls, chips) plus the shell. In exchange, page modules shrank.

*Fonts are the real cost.* Instrument Sans ships as a single variable file with the width axis (57 KB, against 30 KB without it), because display sizes are set condensed. JetBrains Mono is 40 KB, and the serif italic is 15 KB.

*Preloads.* The first build preloaded all three faces, and on this network that pushed LCP to about 1.15 s on `/w/demo`, `/r` and `/calibration`. The mono and the serif are now `preload: false`: figures paint in the size-adjusted fallback mono and then swap. That took LCP back to roughly 0.6 s on every route except three.

*Those three routes.* Their largest element is a paragraph of body text. Chrome records it when Instrument Sans arrives, which is about 1.0 s on this profile. With fonts blocked, `/calibration` LCP is 472 ms, so the 0.4 s gap is the font, not the page.

*The lever not pulled.* Dropping the width axis would save 27 KB, about 140 ms here. The cost would be the condensed display type, which is the main thing that separates the headlines from the default look ([DESIGN.md](DESIGN.md)). Every route stays well under the 2.5 s "good" LCP line even on this throttled phone profile.

*HTML grew where pages now carry more.*
- The landing page has a live market ticker, the demo book and the Kalshi board.
- `/markets` is every Phoenix perp in one table: 388 KB raw, 41 KB gzip.

**Other fixes made while measuring.**

| Change | Before | After |
|---|---|---|
| Kalshi board: a series that failed on one refresh was cached as missing for 60 s, so its card read "not answering" | one series down blanks its card for a minute | `mergeMissing` carries that series from the last good board |
| The ticket's event chips listed releases through 2028 (the upstream slate grew) | 6 chips, repeating Jobs/CPI/Fed | next 14 days, at least 3 |
| Market chart history: Phoenix `candles_v2`, 45 days × 1 h, memoised 5 min per symbol, stale-on-error | none | one upstream call per symbol per 5 min |

## Framer redesign (app/, Nebulink template) — brace-framer

**How measured.** Run `node scripts/measure-ui.mjs <base>` against `next build && next start`. The script is now in the repo; it replaces the earlier, unchecked-in `measure.mjs`. It measures in the same way:
- Bytes are as transferred (gzip), read from the Chrome DevTools Protocol.
- LCP is the median of three cold loads, on a 390×844 phone with about 1.6 Mbps down, 150 ms latency and a 4× CPU throttle.
- Server time is the median of five warm fetches.

"Before" is `origin/main` at `d798ded` (the Instrument redesign), extracted with `git archive`, built, and served next to this build on the same laptop on Dec 4 2026. Neither build had a `.env`: both used live public data with no keys.

| Route | HTML gz | Client JS | CSS | Fonts | LCP |
|---|---|---|---|---|---|
| `/` | 29.7 → 44.0 KB | 153 → 155 KB | 19.1 → 25.8 KB | 112 → **79 KB** | 608 → 772 ms |
| `/today` | 18.0 → 18.5 KB | 154 → 157 KB | 20.2 → 25.7 KB | 96 → **79 KB** | 588 → 756 ms |
| `/events` | 15.8 → 16.3 KB | 154 → 157 KB | 20.2 → 25.7 KB | 96 → **79 KB** | 584 → 620 ms |
| `/e/jobs-2026-12-04` | 17.1 → 17.8 KB | 154 → 157 KB | 20.2 → 25.7 KB | 96 → 101 KB | 612 → 712 ms |
| `/markets` (every Phoenix perp) | 42.4 → 42.9 KB | 154 → 157 KB | 20.2 → 25.7 KB | 96 → **79 KB** | 656 → 680 ms |
| `/markets/SOL` | 28.7 → 29.1 KB | 154 → 157 KB | 21.4 → 26.9 KB | 96 → **79 KB** | 604 → 772 ms |
| `/markets/predictions` | 15.9 → 16.3 KB | 154 → 157 KB | 20.2 → 25.7 KB | 96 → **79 KB** | 576 → 628 ms |
| `/risk` | 12.9 → 13.3 KB | 155 → 157 KB | 21.1 → 25.7 KB | 96 → **79 KB** | 584 → 688 ms |
| `/w/demo` | 21.6 → 22.0 KB | 160 → 162 KB | 20.2 → 25.7 KB | 96 → **79 KB** | 1004 → 1056 ms |
| `/w/demo/n/SOL-1` (ticket) | 14.8 → 15.1 KB | 173 → 176 KB | 20.2 → 25.7 KB | 96 → **79 KB** | 580 → 696 ms |
| `/board` (+ live leverage heat) | 12.5 → 17.1 KB | 155 → 158 KB | 21.1 → 26.8 KB | 96 → **79 KB** | 588 → 632 ms |
| `/receipts` | 12.5 → 12.9 KB | 154 → 157 KB | 22.1 → 27.9 KB | 96 → **79 KB** | 568 → 624 ms |
| `/r/cpi-2026-11-10` | 14.9 → 15.3 KB | 155 → 158 KB | 20.2 → 25.7 KB | 96 → **79 KB** | 972 → **748 ms** |
| `/calibration` | 15.3 → 15.7 KB | 154 → 157 KB | 21.2 → 26.7 KB | 96 → **79 KB** | 976 → 1060 ms |
| `/alerts` (+ live slate) | 11.8 → 14.1 KB | 158 → 160 KB | 22.1 → 25.7 KB | 56 → 79 KB | 580 → 684 ms |

**Reading it.**
- **Fonts are lighter.** The two OFL variable faces total 79 KB (Inter Tight 44 KB and Archivo 34 KB). Before, Instrument Sans with its width axis, JetBrains Mono and Instrument Serif came to 96–112 KB. `/e/[id]` loads a third, 22 KB file: Inter Tight's Greek subset, pulled in by the σ in its "Release jump, 1σ" row.
- **CSS grew by about 5.5 KB gzip.** The causes are the template's gradient tokens, the grain data URIs (two inline SVGs), the tag pill, the reveal keyframes and the light leaks. The landing's own module adds its bento, rows, portal, plans, FAQ and carousel.
- **Client JS grew by about 2.5 KB.** That is the header's "More" dropdown, the phone tab bar's sheet and the landing carousel. Everything new on the landing (dashboard chart, bento, portal, plans, proof slides) and on Board (heat table) is server-rendered.
- **HTML on `/`** is +14 KB gzip, for the eleven template sections. All of them carry live data except the illustrative spike chart.
- **LCP stays under the 2.5 s "good" line** on every route on this throttled phone. The worst routes are `/w/demo` and `/calibration`. On both, the LCP element is a paragraph streamed in with data, so they track the data and not the design; they were the two slowest before as well.

**Fixed while measuring.**

| Change | Before | After |
|---|---|---|
| Landing hero copy faded in from opacity 0 behind a 90–180 ms stagger, so the hero subtitle (the LCP element) was held back | `/` LCP 1272 ms | **772 ms**. The hero h1 and subtitle now rise and de-blur from the first frame (`.rise-text`), with no opacity fade. Tag and buttons keep the fade. |
| Archivo was not preloaded, but body text is the LCP element on most routes | `/calibration` 1256 ms, `/` 1272 ms | Both faces preloaded: `/calibration` 1060 ms; combined with the row above, `/` 772 ms |
| Full-bleed light leaks widened the phone layout viewport (412 → 804 px), so the tab bar's "More" sat off screen and failed its e2e test | horizontal scroll on phones | `overflow-x: clip` on `.app-body` and the landing root; no route overflows at 390 or 1440 (checked on every page in `docs/screens/`) |
| A stale `next start` kept serving a rebuilt `.next` and returned 404 for the new CSS hashes. Pages fell back to Times, which gave a falsely fast 484 ms LCP. | — | Not shipped. Kill the listener on the port before restarting; `measure-ui.mjs` numbers here are from a clean start. |

## Timeout program and client (programs/timeout, lib/timeout) — brace-timeout

**Hot paths.**
- **On-chain:** each keeper crank, a cut or a restore, every play.
- **Client:**
  - deriving play, delegate and permission addresses on every ticket render and keeper round;
  - encoding instructions;
  - decoding plays on every keeper scan;
  - the Timeout ticket on every position × event.

**On-chain compute.** Measured on the real mainnet Phoenix binary in LiteSVM
(`cargo test --test fork -- --nocapture`, `PERF` lines). Each row is a whole
transaction.

| Transaction | CU | Notes |
|---|---|---|
| arm (Timeout arm + Phoenix CreatePermission + SetPermission) | 24,922 | Signed once by the trader. 25,175 on a real validator (fork rehearsal, before the Dec 8 security fixes). |
| cut (keeper, delegated reduce-only, 15 SOL) | 61,647 | 60,098 before the delegate PDA check ([SECURITY.md](SECURITY.md), B7-03). |
| restore (keeper, delegated, 15 SOL) | 58,409 | 56,860 before the same check. |
| baseline: the same cut signed by the trader directly | 42,164 | No Brace. |

Where the cut's 60.1k CU went before the delegate check, from
`sol_log_compute_units` probes that were removed after measuring (the check
adds 1,549 to Brace's own share):

| Part | CU |
|---|---|
| Brace's own checks: accounts, clock, window, position read before and after, state write, tip, event | ~2,300 |
| CPI hop: the runtime serializes Phoenix's orderbook, spline and arena accounts into the call | ~13,600 |
| Phoenix's delegated order: matching plus the permission check | 44,225 |

**Before/after:**
- **Position reads.** These were already zero-copy (bytemuck plus Phoenix's
  borrowed `Trader` view, about 270 CU per read), so there was nothing to
  redesign in-program. The remaining overhead is the runtime's CPI account
  copy, which every program that CPIs Phoenix pays, Flight included.
- **Compute-unit limits.** Before: the 200k default per instruction. After:
  explicit limits from these measurements (`COMPUTE_UNIT_LIMITS`: arm 60k,
  crank 100k, close 10k). That halves the priority fee per crank at any CU
  price (100k vs 200k × price) and lets blocks pack more cranks.
- **Arm's cost was not fixed.** Phoenix derives the permission PDA's bump
  on-chain at about 1.5k CU per miss, so arm varied with the random play id;
  on the fork one id pushed it past the old 40k limit. Before: 25k + 1.5k per
  missed bump, unbounded. After: `newPlayIdFor` grinds the id for a bump-255
  permission PDA (two tries, about 1 ms client-side), so arm is a fixed
  25,175 CU. The 60k limit is headroom for ids chosen elsewhere.

**Program size.** Before: 43,288-byte SBPF v0 binary, which Agave 4.1 refuses
to deploy next to Phoenix's v3 features. After: `cargo build-sbf --arch v3`,
40,424 bytes (4% smaller) with identical CU. At `--max-len 65000` it locks
0.4536 SOL of rent, measured on the fork. The devnet build against the stub
venue is 38,648 bytes; the stub itself is 24,752. The Dec 8 security fixes
([SECURITY.md](SECURITY.md)) grew the mainnet build to 42,720 bytes and the
devnet build to 40,952, both under the `--max-len` they deploy with (65,000
on mainnet, 48,000 in `scripts/timeout-devnet.sh`).

**Client.** `BENCH=1 pnpm vitest run lib/timeout/timeout.bench.ts`:

| Case | mean ms | p99 ms |
|---|---|---|
| play + delegate + permission PDAs, uncached (before) | 0.569 | 1.376 |
| play + delegate + permission PDAs, memoised (after) | 0.014 | 0.051 |
| `isOnCurve` (one ed25519 decompression check) | 0.073 | 0.115 |
| encode arm data | 0.0005 | 0.0013 |
| encode Phoenix market-order data | 0.0003 | 0.0007 |
| decode a play account (320 B) | 0.012 | 0.018 |
| Timeout ticket: sizing, fees, bounds, liq odds before and after | 0.273 | 0.696 |

- **PDA derivation:** memoising it (PDAs are pure functions of their seeds;
  the cache is an LRU of 4096 entries) makes repeat derivations **40× faster**.
  That repeat case is the common one: every ticket re-render and every keeper
  round re-derives the same plays.
- **Bundle size:**
  - Before, building transactions through the Rise SDK: 976 KB minified,
    244 KB gzip.
  - After, `lib/timeout` (`instructions` + `account`): 10.8 KB minified,
    **4.2 KB gzip, 57× smaller**.
  - Measured with `bun build --minify --target=browser`.
- **IO, keeper:**
  - An idle round costs **1 RPC call**: one `getProgramAccounts`, filtered
    server-side by `dataSize` 320 and a memcmp on the `brcplay1`
    discriminator.
  - Each due leg adds 1 `simulateTransaction`, plus 2–6 send and status
    calls if it passes.
  - A leg that would fail is skipped after the simulation, so it pays no fee.
  - When a leg is due by wall time, one `getAccountInfo` on the Clock sysvar
    re-plans on the chain's clock. Before, a restore sent on wall time failed
    `TooEarly` on the fork and cost a wasted simulation and a round; after,
    no early sends. Idle rounds still cost 1 call.
  - All of these counts are asserted in `lib/timeout/keeper.test.ts`.

## Markets and alerts (lib/markets, lib/alerts) — brace-markets

### Design changes measured

| Change | Before | After |
|---|---|---|
| Ladder probe for an hour that is not yet trading | `/events/KXSOLD-…?with_nested_markets=true`: about 544 KB, 300 strikes, all `initialized` | `/markets?event_ticker=…&status=open`: 27 B, with the empty answer cached until the top of the hour |
| Fed board lookup | Naive: list the series' events, then fetch each (N+1), 18 calls, about 155 KB | Calendar-guessed ticker: 1 call, 8.9 KB. Fallback: 2 calls, 143 KB. |
| Retained cache per hourly ladder | Raw body: 531 KB | Normalised ±25% band: 60 KB, 131 strikes. The full ladder normalised is 137 KB. |
| Alert risk scoring, 10k subs over 2k wallets | 10,000 Phoenix account reads | 2,000 (one per wallet per event) |
| Alert email delivery, 6,000 emails | 6,000 provider calls | 60 Resend batch calls |
| Alert store reads per run, 10k subs | 10,001 (read every subscription) | 2 reads plus 3 list calls (incremental index); an already-sent slot costs 1 read |

### Upstream calls per quote (`pnpm bench`, recorded Kalshi fixtures)

| Case | Upstream calls | Cache hits | Bytes |
|---|---|---|---|
| Quote all kinds, Fed, cold | 7 | 0 | 28.6 KB |
| Quote all kinds, Fed, warm (within TTL) | 2 | 5 | 0.1 KB |
| Quote all kinds, jobs, cold | 7 | 0 | 136.9 KB |
| Quote all kinds, jobs, warm (within TTL) | 1 | 6 | 0.0 KB |
| 50 concurrent identical quotes | 7 in total (coalesced) | n/a | n/a |

On a warm quote, only order books whose 4 s TTL has lapsed are refetched. Event and ladder metadata are cached for 60 s to 10 min.

Live, from a laptop on Dec 3 2026, a SOL long at 65.5 with liq at 63.5 cost 6 upstream calls and 858 ms cold. That quote returned:
- a payrolls hedge;
- a KXSOLD floor;
- a World fixture window.

`GET /api/markets/status` exposes the live hit rate, stale-served count, coalesced count and bytes per host.

### CPU and memory (`pnpm bench`)

| case | calls | mean ms | p50 ms | p99 ms |
|---|---|---|---|---|
| parse full hourly ladder event (300 strikes, 531 KB) | 50 | 0.6282 | 0.6145 | 0.8046 |
| parse not-yet-trading probe (status=open, 27 B) | 5000 | 0.0003 | 0.0002 | 0.0004 |
| toLadder on trimmed band (monotone curve + implied sd) | 2000 | 0.0047 | 0.0045 | 0.0071 |
| walkAsks, 20-level book, 600 contracts | 20000 | 0.0002 | 0.0001 | 0.0007 |

The quote engine's CPU is negligible next to network: building every ticket takes well under a millisecond.

### Alert fan-out (`lib/alerts/alerts.bench.ts`)

The bench runs 10,000 confirmed subscriptions over 2,000 wallets: 60% email, 30% push, 10% Telegram. It uses an in-memory store and fake senders.

| | Naive | Shipped |
|---|---|---|
| Store reads | 10,001 | 2 plus 3 lists |
| Store writes | 1 | 1 (sent marker) |
| Wallet risk computations | 10,000 | 2,000 |
| Provider calls | 10,000 | 4,060 (60 email batches, 3,000 push, 1,000 Telegram) |
| Dispatch wall time | n/a | 353 ms |
| Heap growth | n/a | 19.3 MB |

Web Push has no batch call; each browser endpoint is one encrypted POST, 16 in flight. Telegram runs 10 in flight, well under its 30 messages per second limit.

## Trading and Neutralize (lib/trade, lib/wallet, /api/trade, /w/[address]/n) — brace-trade

**Hot paths.**
- **Repricing:** the ticket recomputes on every slider tick and toggle.
- **Building a transaction:** packet, instruction, blockhash, priority fee, compile, simulate.
- **Relaying a transaction:** send, confirm, rebroadcast.
- **Wallet code:** it would otherwise ship on every page.

**Ticket repricing (`pnpm bench lib/trade/trade.bench.ts`).** The redesign moved
the work off the network:
- The server sends a `TicketSeed` once: position, market fee, model inputs, and 40 book levels a side, about 1.9 KB of JSON.
- The browser reprices every change locally with the same `lib/odds` engine.

| Case | Before (server-priced per change) | After (local) |
|---|---|---|
| Timeout ticket, one slider tick | one round trip, ≥200 ms (the warm build path below) | **0.29 ms p50**, 0.42 ms p99 |
| Shield ticket | same | 0.32 ms p50 |
| `walkBook`, 40 levels | — | 0.1 µs p50 |
| `minSlippageToFill` | — | 0.5 µs p50 |

**Transaction build (`POST /api/trade/build`).** Measured live on mainnet with
`build.live.test.ts`, Dec 3 2026: a reduce-only ZEC cut on a real isolated
position, simulated only.

| | Cold (first build on an instance) | Warm (redesigned path) |
|---|---|---|
| Wall time | 1,436 ms | **203 ms** |
| Solana RPC calls | 3 (blockhash, priority fees, simulate) | **1** (simulate) |
| Phoenix API calls | 2 (exchange snapshot, orderbook) | **0** |
| Compute used / limit | 136,420 / 200,000 CU | same |
| Transaction size | 502 B wire, 740 base64 chars | same |

What changed between cold and warm:
- **Exchange snapshot** (markets, lot sizes, fees): fetched once per instance and cached for 10 minutes.
- **Orderbook:** cached for 1.5 s and shared by concurrent requests.
- **Blockhash and priority-fee sample:** memoized for 10 s, with in-flight requests de-duplicated. Both are fetched in parallel.
- **Compute limit:** fixed per action (200k order, 260k Flight-wrapped order, 120k transfer) instead of a probe simulation. A second simulation runs only when usage exceeds 90%.
- **Resilience:**
  - RPC 429s and 5xx are retried 3 times with backoff and `Retry-After`.
  - Phoenix orderbook 429s and 5xx are retried twice. After that the last good book is served if it is under 10 s old. Orders still simulate and carry a limit.

**Relay (`POST /api/trade/send`).** One `sendTransaction` (with
`skipPreflight`, because the build already simulated), then a
`getSignatureStatuses` poll every 1.5 s, rebroadcasting every second poll until
confirmed or past `lastValidBlockHeight`. A typical 2–4 s confirmation costs
3–5 RPC calls; on the surfpool fork a landing transaction confirmed in **2**.

**Deadline-bound relay (before/after).** Each relay call used the RPC client's
defaults: a 10 s timeout and 3 retries. A stalled rebroadcast could therefore
overrun the relay's own deadline. On the fork, a failing transaction given an
8 s deadline came back after **18.6 s**. Now every call is capped by the time
left on the deadline, and polls are not retried (the next poll is the retry).
The same case now returns in **10.2 s**, reported as `failed`.

**Bundle (`pnpm build`, Next 16.5 Turbopack, gzip).**

| Code | Where it loads | Size |
|---|---|---|
| Rise SDK (`@ellipsis-labs/rise`, 1.27 MB raw) | server only | **0 B client** |
| `@solana/kit` | server only (the browser handles bytes with ~40 lines of base64/base58) | **0 B client** |
| Wallet Standard discovery (`@wallet-standard/app`) | lazy, on first wallet use | 0.95 KB |
| Wallet store + menu + armed-play badge (header) | every page | 7.9 KB |
| Ticket, review panel, cover panel, armed plays | `/w/[address]/n/[pos]` only | 13.7 KB |

## Crowd odds, calendar, reactions and venues (lib/crowd, lib/calendar, lib/reactions, lib/venues) — brace-data

### Design changes measured

| Change | Before | After |
|---|---|---|
| NFL game odds (Polymarket) | `/events` per game: about 1 MB each, 20 MB for the week | `/markets?sports_market_types=moneyline&tag_id=450`: one call for 16 games |
| Hyperliquid outcome metadata | `outcomeMeta` (~100 KB) on every read | Cached 5 min; only `allMids` refreshes on the 60 s TTL |
| Polymarket recurring questions | List a series, then fetch each event (N+1) | `series_id=…&closed=false&order=endDate&limit=4`: 1 call per question |
| My risk, venues where the wallet has no account | 3 upstream calls on every warm read (404s were not cached) | 0: "no account" is remembered for 60 s |
| Pacifica marks | One `/info/prices` per wallet | One shared read every 10 s for all wallets |
| Calendar consensus (Forex Factory, ~2 requests per 5 min allowed) | n/a | At most 1 read an hour per instance, 24 h stale-on-error; dates never depend on it |

### Upstream calls per page read (`pnpm bench`, `lib/venues/data.bench.ts`, recorded fixtures)

| Read | Upstream calls | Cache hits | Bytes |
|---|---|---|---|
| Odds board, cold (30 questions, 9 topics, Kalshi off) | 23 | 4 | n/a |
| Odds board, warm (within 60 s) | 0 | 27 | n/a |
| My risk, 4 non-Phoenix venues, cold | 6 | 0 | 6.9 KB |
| My risk, 4 non-Phoenix venues, warm | 0 | 6 | 0 |
| My risk, 20 concurrent identical reads | 6 in total (coalesced) | 114 | n/a |
| Prediction positions, cold | 1 | 0 | 17.1 KB |
| Prediction positions, warm | 0 | 1 | 0 |

Cache hit rate by host across the bench run:

| Host | Hit rate |
|---|---|
| perps-api.jup.ag | 91% |
| api.pacifica.fi | 91% |
| mainnet-api1.bulk.trade | 90% |
| tradingapi.bullet.xyz | 91% |
| api.hyperliquid.xyz | 83% |
| gamma-api.polymarket.com | 50% |
| api.jup.ag | 50% |

Live, from a laptop on Dec 3 2026:

- **The full Odds board** with Kalshi on: 32 upstream calls and about 2.4 s cold; 0 calls and about 1 ms warm. A cold board moved about 1.9 MB from Gamma, 126 KB from Hyperliquid and 77 KB from Kalshi. Live hit rates were Gamma 0.49, Hyperliquid 0.83 and Kalshi 0.27. Gamma resets about 1 connection in 3 from India, and the 3 retries absorb it.
- **My risk** on three real wallets (Jupiter, Pacifica, Bullet): 5–6 calls and 200–870 ms cold; 0 calls warm.
- **`pnpm reactions`:** 618 Binance klines calls in 27 s, offline, committed as JSON.
- **`pnpm calendar:check`:** 24 checks against 6 sources in about 10 s.

### CPU (`pnpm bench`)

| case | calls | mean ms | p50 ms | p99 ms |
|---|---|---|---|---|
| calendar(): Dec 1 – Mar 1, all categories | 500 | 0.0338 | 0.0315 | 0.0966 |
| calendar(): one symbol, high impact | 500 | 0.0271 | 0.0257 | 0.0855 |
| reaction() + lastPrints() | 20000 | 0.0004 | 0.0002 | 0.0015 |
| parseJupiterPerps (2 positions) | 20000 | 0.0009 | 0.0007 | 0.0019 |
| parseBullet (3 positions) | 20000 | 0.0019 | 0.0018 | 0.0024 |
| parsePredictionPositions (10 positions) | 20000 | 0.0032 | 0.0030 | 0.0055 |

All of these are pure, so network time dominates. The calendar query is cheap enough to run per request. `cachedCalendar` still caches it for 300 s, together with its Phoenix earnings input.

## Product structure (app/, five sections and the Today command center) — brace-product

**How measured.** Same method as above: `node scripts/measure-ui.mjs` against `next build && next start`, a 390×844 phone at about 1.6 Mbps, 150 ms latency and a 4× CPU throttle, LCP the median of three cold loads. "Before" is `b047be8` (the Framer redesign), extracted with `git archive`, installed offline from the same pnpm store, built and served next to this build on the same laptop on Dec 4 2026. No `.env` on either: live public data, no keys. `/w/demo` and `/today` were run three times each; the table shows the middle run.

| Route | HTML gz | Client JS | CSS | Fonts | LCP |
|---|---|---|---|---|---|
| `/today` (command center) | 18.4 → 20.7 KB | 156.8 → 158.7 KB | 25.7 → 26.0 KB | 78.6 KB | 752 → 724 ms |
| `/events` (+ impact, typical move, your-book chips) | 16.2 → 16.9 KB | 156.8 → 158.7 KB | 25.7 → 26.0 KB | 78.6 KB | 636 → 688 ms |
| `/e/jobs-2026-12-04` (your book first) | 17.7 → 17.9 KB | 156.8 → 158.7 KB | 25.7 → 26.0 KB | 100.6 KB | 720 → 736 ms |
| `/markets` | 42.9 → 43.0 KB | 156.8 → 159.7 KB | 25.7 → 26.0 KB | 78.6 KB | 676 → 740 ms |
| `/markets/SOL` (ticker strip, chart + rail) | 29.0 → 30.2 KB | 156.8 → 158.7 KB | 26.9 → 27.2 KB | 78.6 KB | 756 → 696 ms |
| `/risk` | 13.3 → 13.5 KB | 156.8 → 158.7 KB | 25.7 → 26.0 KB | 78.6 KB | 708 → 700 ms |
| `/w/demo` (matrix replaces the slate) | 22.0 → 22.5 KB | 162.3 → 164.2 KB | 25.7 → 26.0 KB | 78.6 KB | 824 → 836 ms |
| `/board` (now a Markets tab) | 17.1 → 17.4 KB | 157.8 → 159.7 KB | 26.9 → 26.0 KB | 78.6 KB | 624 → 704 ms |
| `/receipts` (now a Proof tab) | 12.9 → 13.1 KB | 156.8 → 158.7 KB | 27.9 → 26.0 KB | 78.6 KB | 620 → 688 ms |
| `/calibration` (now a Proof tab) | 15.7 → 15.8 KB | 156.8 → 158.7 KB | 26.7 → 26.0 KB | 78.6 KB | **1072 → 700 ms** |
| `/alerts` (now the header bell) | 14.1 → 14.2 KB | 159.8 → 161.7 KB | 25.7 → 26.0 KB | 78.6 KB | 688 → 700 ms |

Server p50 stayed between 8 and 25 ms on every route in both builds.

**Reading it.**
- **The restructure is close to free.** The positions × events matrix, the event cards, the ticker strip and the your-position rail are all server components: no new client code ships for them. Client JS rose 1.9 KB on every route, which is `AddressForm` now being part of `/today` and prefetched with the Today tab. LCP moves are within the ±60 ms run-to-run noise of this rig, except `/calibration`.
- **`/calibration` LCP fell from 1072 to 700 ms.** Its LCP element was a large paragraph that streamed in with data under a 56 px headline. The compact app header puts the title and lede in the prerendered shell, so they paint on the first frame.
- **HTML on `/today` grew 2.3 KB gzip** for the matrix (twelve cells of the demo book, each a link to its ticket) and six event cards. With a saved book of 12 positions it is 21.5 KB: the matrix caps at 8 rows and 4 events, and the rest of the book is one line pointing to it.
- **One wallet read per page, cached.** Today, a market page, an event page and the events list each read the saved book through `getWalletView`, which sits on `lib/phoenix`'s 15-second per-wallet cache. Opening Today then a market then an event costs one Phoenix read, not three. The cookie only carries a public address, validated as a 32-byte base58 key before any fetch.
- **No CSS growth.** Removing the "More" dropdown, the phone sheet and the centred hero rules paid for the matrix, the ticker strip, the sub-tabs and the impact marker: CSS is 26.0 KB on every route, flat or down.

**Fixed while measuring.**

| Change | Before | After |
|---|---|---|
| The header's Alerts bell is visible on phones (the old Alerts link sat in "More"), so the viewport prefetch pulled the Alerts page's client chunk on every route | +4.9 KB client JS on every route | `prefetch={false}` on the bell: +1.9 KB (2.7 KB gzip saved per page view; Alerts is a once-a-week page) |

## Trade terminal (/trade/[market], lib/terminal) — brace-terminal

Measured on a local production build (`next build && next start`, laptop, Dec 4 2026):
- route budget: `node scripts/measure-ui.mjs`;
- streaming cost: `node scripts/measure-terminal.mjs`;
- hot paths: `pnpm bench`, `lib/terminal/terminal.bench.ts`.

### Route budget

`/markets/SOL` was the trade entry before the terminal; it is the baseline.
"First cut" is the terminal as it first shipped (734b0f2).

| Route | HTML gz | Server p50 | Client JS (gz, all chunks after idle) | CSS | Fonts | LCP |
|---|---|---|---|---|---|---|
| `/markets/SOL` (baseline) | 29.3 KB | 14 ms | 165.2 KB | 26.9 KB | 78.6 KB | 808 ms |
| `/trade/SOL`, first cut | 51.7 KB | 17 ms | 436.3 KB | 26.5 KB | 78.6 KB | 828 ms |
| `/trade/SOL`, now | **29.3 KB** | 24 ms | **256.3 KB** | 27.0 KB | 78.6 KB | 824 ms |

The terminal now costs 91 KB over the baseline:
- 55 KB is lightweight-charts. It is lazy: `next/dynamic` with `ssr: false`, fetched after first paint behind a skeleton.
- About 36 KB is the terminal itself: ticket, book, tables and stores.

The transaction dialog, funds dialog, Neutralize drawer, Privy and plan runner load only when opened.

### What the first cut shipped by mistake, and the fixes

| Problem | Cost | Fix |
|---|---|---|
| `Chart.tsx` imported the `DEFAULT_TF` constant from the server data loader (`app/trade/_lib/data.ts`). That pulled the loader's whole import graph into the client: the Rise SDK and its zod schemas, the calendar, earnings dates and reaction tables. | 94 KB zod + ~85 KB calendar/odds data | Constant moved to `lib/terminal/candles.ts`. Client code imports only types from the loader; a unit test (`terminal bundle boundary`) fails on any value import. |
| Picker rows for all 115 markets were in the page payload. | ~45 KB raw | The picker searches the 115 symbols already in the spec tuples immediately. Names, prices, volume and next release come from the CDN-cached `/api/v1/markets` (21 KB gz), fetched on first hover, focus or open. |
| 115 full market specs. | ~52 KB raw | Tuples of `[symbol, lots, tick, fees, mm, iso, tiers]`, with tiers cut after the first 1x tier (`app/trade/_lib/wire.ts`): ~9 KB. |
| 400 seed candles as objects with 13 keys and full-precision floats. | ~77 KB raw | 300 bars as 10-number tuples at 6 significant digits: ~24 KB. |

### Streaming steady state (`scripts/measure-terminal.mjs`, SOL, 30 s window, 1600×1000)

| CPU | WS frames/s | WS KB/s | Script ms/s | Layouts/s | Style recalcs/s | Long tasks | JS heap |
|---|---|---|---|---|---|---|---|
| 1x | 22.7 | 8.7 | 6.9 | 28.1 | 43.9 | 0 | 6.6 MB |
| 4x throttle | 22.9 | 9.2 | 23.3 | 31.0 | 45.1 | 0 | 6.8 MB |

Phoenix sends about 23 frames a second across book, mark, funding, fills and candle. The terminal spends under 1% of a core on them at 1x, and 2.3% at a 4x throttle, with no long tasks.

Two things keep it there:
- **One React commit per animation frame, at most.** Each store slice (`lib/terminal/store.ts`) coalesces frames and flushes once per frame.
- **One WebSocket per tab.** It is shared and ref-counted (`lib/terminal/feed.ts`), and switching markets swaps subscriptions instead of reconnecting.

Lists stay cheap:
- The book renders only the rows that fit its measured height.
- History tables are windowed (`VirtualRows`) and page from Phoenix on scroll.

### Hot paths (`pnpm bench`)

| Case | p50 | p99 |
|---|---|---|
| `shapeBook`: 2×60 levels into 2×13 rows (per book frame) | 1.1 µs | 2.3 µs |
| Fills frame: parse and merge into a 60-print tape | 2.3 µs | 5.4 µs |
| Ticket preview, cross, merged with an open position (per keystroke) | 0.5 µs | 1.6 µs |

The bench fails if any case's p50 passes 0.5 ms.

## Product shell (home, events, markets, portfolio, proof, alerts, terms) — brace-shell

Measured on a local production build (`next build && next start`, laptop, Dec 4 2026), no `.env`: live public data, no keys.
- Route budget: `node scripts/measure-ui.mjs`. The rig is a 390×844 phone at about 1.6 Mbps, 150 ms latency and a 4× CPU throttle. LCP is the median of three cold loads.
- "Before" is the Product structure table above (`e00cf70`). `/` replaced `/today` as the command center, and `/w/[address]` replaced `/w/demo`.
- Full-render times are `curl` total time on the same server. TTFB is the prerendered PPR shell, 1–3 ms on every route.

### Route budget

| Route | HTML gz | Server p50 | Client JS | CSS | LCP |
|---|---|---|---|---|---|
| `/` (was `/today`) | 20.7 → 37.0 KB | 22 ms | 158.7 → 165.3 KB | 26.0 → 25.8 KB | 724 → 800 ms |
| `/events` (whole calendar, not one week) | 16.9 → 25.2 KB | 17 ms | 158.7 → 165.3 KB | 26.0 → 25.8 KB | 688 → 784 ms |
| `/e/jobs-2026-12-04` | 17.9 → 24.6 KB | 13 ms | 158.7 → 168.5 KB | 26.0 → 27.0 KB | 736 → 816 ms |
| `/markets` (sortable table, sparklines) | 43.0 → 38.7 KB | 18 ms | 159.7 → 165.4 KB | 26.0 → 25.8 KB | 740 → 844 ms |
| `/portfolio` (signed out) | new: 12.6 KB | 7 ms | 169.0 KB | 25.8 KB | 756 ms |
| `/w/[address]` (was `/w/demo`; 12 live positions) | 22.5 → 21.5 KB | 12 ms | 164.2 → 168.8 KB | 26.0 → 25.8 KB | 836 → 784 ms |
| `/w/[address]?tab=trades` (100 fills) | new: 39.8 KB | 20 ms | 168.8 KB | 25.8 KB | 816 ms |
| `/board` | 17.4 → 16.8 KB | 20 ms | 159.7 → 165.4 KB | 26.0 → 25.8 KB | 704 → 784 ms |
| `/receipts` | 13.1 → 12.6 KB | 7 ms | 158.7 → 165.4 KB | 26.0 → 29.9 KB | 688 → 776 ms |
| `/calibration` | 15.8 → 15.3 KB | 8 ms | 158.7 → 165.4 KB | 26.0 → 29.9 KB | 700 → 784 ms |
| `/alerts` | 14.2 → 13.8 KB | 7 ms | 161.7 → 168.5 KB | 26.0 → 27.0 KB | 700 → 760 ms |
| `/terms` | new: 16.0 KB | 8 ms | 164.4 KB | 26.8 KB | 764 ms |

**Reading it.**
- **About 6.6 KB more client JS on every route, shared by all of them.** It comes from three places:
  - the auth island that loads Privy on demand. Privy's SDK ships only when a visitor presses Sign in, or at idle time for a returning session.
  - the search palette;
  - the watchlist store.
- **LCP is 50–100 ms later across the board, the same on unchanged pages.** That covers `/receipts` and `/calibration`, whose bodies did not grow. So it is mostly this rig's run-to-run spread (about ±60 ms) plus the shared JS above. It is not page weight.
- **The home page grew 16 KB of HTML for what it now shows:**
  - a hero event with crowd odds and a 7-day chart;
  - breaking moves;
  - most-at-risk markets;
  - eight market cards with sparklines;
  - the week ahead.
  All of these are server-rendered, so none of it is client JS.
- **`/events` grew 8 KB because it lists the whole calendar, not one week.** Macro, earnings, unlocks and sports now come from the calendar sources.
- **Portfolio history is lazy per tab.** `?tab=trades` is the heaviest view (100 fills, 40 KB). The default tab does not pay for it.

### Fixed while measuring

| Change | Before | After |
|---|---|---|
| The calendar cache never hit: `cachedCalendar` keyed on millisecond-precise `from`/`to`, so every request was a new key and re-read every calendar source | warm `/events` **5.12 s**, every request | window rounded to whole hours before the key: warm `/events?cat=crypto` **19 ms** full render (828 ms cold) |
| `/api/v1/search` waited on market stats and the calendar with no bound. A cold calendar held the whole palette (CI e2e timeouts) | unbounded (~5 s cold) | stats wait at most 2.5 s and the calendar at most 4 s. A partial answer is cached 5 s, a full one 60 s. Cold 361 ms, warm 5 ms, 5.4 KB gz |
| `/w/[address]` rendered its h1 only after every Phoenix read | heading after ~1.4 s cold | heading in the static shell; the portfolio streams under it. Full render 1.41 s cold, 19 ms warm |

### Phoenix reads per portfolio view

Phoenix rate-limits its trader endpoints per IP. Each read is a `use cache` entry keyed by wallet and shared by every request (`app/_lib/portfolio.ts`). Trader state is cached 15 s; PnL, collateral totals and history are cached 30 s.

| View | Wallet-scoped Phoenix reads (cold) | Warm |
|---|---|---|
| Positions, event risk, balances or trade history tab | 4: trader state, PnL series, collateral totals, last 200 fills (range volume and the trades tab) | 0 |
| Open orders, order history, funding or transfers tab | the 4 above + 1 for that tab's history | 0 |
| Switching range (24h / 7d / 30d) | 1: the PnL series at that resolution | 0 |

Market data (specs, stats, logos) is shared across every wallet and every page, not per view.

## Landing (`/`) and per-route CSS — brace-shell

Same rig and build as the section above (local `next build && next start`, Dec 4 2026). The machine was slower in this session: `/receipts`, whose page did not change, measured 776 ms LCP earlier and 952–960 ms here, so compare rows within this section only.

- `/` is the new landing (live data, 16 sections). The app home moved to `/app` unchanged.
- **Render-blocking CSS** is the gzip size of the stylesheets linked from each page's HTML. measure-ui's CSS column also counts stylesheets that `<Link>` prefetches for other routes, so it barely moves.
- A dash means LCP was not measured with the default chunking.

| Route | HTML gz | Client JS | Render-blocking CSS, default → `graph` | LCP, default → `graph` |
|---|---|---|---|---|
| `/` (landing) | 52.5 KB | 168–170 KB | 28.8 → 20.4 KB | 1052 → 948 ms |
| `/app` | 37.0 KB | 164 KB | 28.8 → 17.0 KB | 1000 → 816 ms |
| `/events` | 25.4 KB | 162 KB | 29.7 → 13.5 KB | — → 732 ms |
| `/markets/SOL` | 30.0 KB | 163 KB | 28.8 → 16.6 KB | — → 764 ms |
| `/receipts` | 12.6 KB | 162–165 KB | 28.8 → 13.3 KB | 960 → 640 ms |
| `/trade/SOL` | 29.0 KB | 254 KB | 28.8 → 17.8 KB | — → 780 ms |

**Reading it.**
- **The landing costs about 4–5 KB of client JS over the app home.** That is the leverage slider (`LeverageExplainer`) and the proof carousel. The ladder of odds behind the slider is computed on the server by the same engine as every other number, so the slider does no math in the browser.
- **The landing's HTML is 52.5 KB gz** for 16 sections of server-rendered live data. Its below-the-fold terminal screenshot is lazy and served by `next/image` (27 KB at 750 px).
- **Default CSS chunking merged every route's CSS modules into one shared file.** Adding the landing's 7 KB stylesheet therefore grew every route's render-blocking CSS to 28.8 KB.
- **`experimental.cssChunking: "graph"` (Turbopack) fixed it.** It groups CSS by route, so each route now blocks on 13–20 KB instead of 28.8 KB, at the cost of 5–6 stylesheet requests instead of 2. LCP on this rig improved by 100–320 ms. Every page was checked visually at 1440 and 390 for ordering problems, and none were found; e2e passes.
- **Server p50 for `/` is 22–24 ms.** The landing reuses the app home's cached joins (`getHome`) and memoises the leverage ladder per market and release.

### Layout audit (1440, 1280, 1024, 768, 390)

Every page at each width was checked (`/`, `/app`, events, an event, markets, a market, the terminal, portfolio, a wallet and its risk tab, board, receipts, a receipt, accuracy, alerts, terms) for horizontal overflow, elements past the viewport, and side-by-side panels whose heights differ by more than 160 px (the "blank space" problem):

- **Overflow:** none on any page at any width.
- **Fixed:**
  - App home hero vs. the "most at risk" column: the carousel now stretches to the row.
  - `/markets/SOL` chart vs. its rail: the chart grows to the rail's height.
  - Landing dashboard at 1024–1279: the side column shows the next events only.
  - Landing tiles at 481–809 now sit in a 2×2 grid.
  - Final-CTA rows on phones no longer overlap.
  - Eight market cards were cut to four on phones.
- **Left as is:**
  - `/terms`: the table of contents is sticky beside a long body; that is intended.
  - (Fixed later the same day) `/trade/SOL` from 900 to 1279 px: the ticket spanned both the chart and book rows and ended about 300 px early. The ticket now sits beside the chart (the row grows to fit it) and the account sits beside the book, with positions full width. From 1280 up, the chart row is at least 560 px, so the ticket's sign-in button is no longer hidden inside its scroll area.

Before and after screens: [before/app-home-blank-space-desktop.jpg](screens/before/app-home-blank-space-desktop.jpg) → [app-desktop.jpg](screens/app-desktop.jpg); [before/market-sol-blank-space-desktop.jpg](screens/before/market-sol-blank-space-desktop.jpg) → [market-sol-desktop.jpg](screens/market-sol-desktop.jpg); landing at [home-desktop.jpg](screens/home-desktop.jpg) and [home-phone.jpg](screens/home-phone.jpg).

## Landing copy pass (`/`) — brace-landing-copy

The landing now carries "Brace landing page copy" in page order: a live line in the hero, two labelled live strips, event tables, step status, "Try it in 60 seconds", Why Solana, proof cards, "Built during the hackathon" and the notes. Same rig as above: local `next build && next start`, `node scripts/measure-ui.mjs http://localhost:3011 /` (390 px phone, 1.6 Mbps, 150 ms, 4x CPU), Dec 4 2026. Baseline is `69f384b` built and measured in the same session.

| `/` | HTML gz | Server p50 | Client JS | CSS | LCP |
|---|---|---|---|---|---|
| Before (`69f384b`) | 52.8 KB | 28–29 ms | 168.0 KB | 34.9 KB | 948–968 ms |
| After | 60.7 KB | 25 ms | 170.7 KB | 38.1 KB | 1004–1008 ms |

**Reading it.**
- **HTML +7.9 KB gz** is the new copy: four more blocks, two tables, nine FAQ answers and the notes. It is all server-rendered; nothing new fetches.
- **No new data calls.** Every new live value (top bar count, hero live line, strip age, week table, distances in the explainer, accuracy record) reads the `getLanding` result the page already had, or `getCalibration`, which the old proof carousel already read. Server p50 did not grow.
- **Client JS +2.7 KB.** The proof carousel island is gone; the one new island is `LocalTime` (each event time in the reader's zone, one shared `Intl.DateTimeFormat`, no timers, renders nothing on the server so there is no hydration mismatch). The rest is chunk regrouping.
- **LCP +40–60 ms.** The LCP element is still the hero paragraph, which is now longer, and the live line sits under it. Its Suspense fallback reserves the line's height, so the stream does not shift the layout.
- **Layout.** Checked at 390, 768, 1024, 1280 and 1440: no horizontal overflow at any width, and the two event tables stretch to the same height.

## Landing: next events, inside the app, the whole venue (`/`) — brace-landing-more

Three sections join the landing: **The next events, priced** (after Events), **Inside the app** (after How it works) and **The whole venue** (after Liq odds, explained). Same rig as above: local `next build && next start`, `node scripts/measure-ui.mjs <base> /` (390 px phone, 1.6 Mbps, 150 ms, 4x CPU), Dec 4 2026. Baseline is `fd31c10`, exported and built in the same session. The two servers were measured interleaved, twice each. Server p50 is the median of 15 sequential warm `curl`s per build, also interleaved.

| `/` | HTML gz | Server p50 | Client JS | CSS | LCP |
|---|---|---|---|---|---|
| Before (`fd31c10`) | 60.7 KB | 20–22 ms | 170.7 KB | 38.1 KB | 1044 ms (one 1324 ms outlier) |
| After | 66.1 KB | 21–22 ms | 170.9 KB | 38.8 KB | 1024–1044 ms |

**Reading it.**
- **HTML +5.4 KB gz** is the three sections' markup, all server-rendered. No new client island: the cards reuse `Countdown` (one shared 1 Hz clock for the page) and `LocalTime`, which the page already shipped. Client JS moved by 0.2 KB of chunk regrouping.
- **No new upstream calls for "The next events, priced".** It reads `home.heroes` from the `getLanding` result the page already had: the crowd odds, markets moved and 20x liq odds are joined once in `getHome`.
- **One storage read per instance per 30 s for "The whole venue".** `getVenueScan` reads the venue scan through the same memo as the board and receipts. It sits in its own Suspense boundary below the fold, so it never holds back the hero or the LCP.
- **The venue scan now refreshes from page views too.** Before, only `GET /api/v1/venue/risk` refreshed it, so the stored scan could sit for hours: it was 6 h old when this work started. When the scan is older than 15 minutes, a landing view schedules `refreshVenueRisk` with `after()`. The response is sent first. Each instance tries at most once per 6 minutes, and the store lock keeps instances from scanning at the same time. Locally, one landing view re-scanned the venue in 118 s (170 Phoenix calls, 0 errors). The memo was then dropped and the next view showed "Scanned 2m ago".
- **Screens are images, lazy and sized.** The three tour images are 2x crops (1280 × 800, and 2464 × 1080 for the board). `next/image` serves them as WebP: 8–13 KB each at 640 w, 19–30 KB at 1200 w and 59 KB for the board at 2048 w. None of them loads before the reader scrolls to the section.
- **LCP unchanged.** The LCP element is still the hero paragraph, and every new section is below the fold.
- **Layout.** At 390, 900 and 1440 there is no horizontal overflow (`scrollWidth − innerWidth = 0`). From 760 to 1099, a lone third card spans the row, so no grid cell sits empty. The new liq odds table has its own class, so the phone rule that turns event tables into cards does not touch it.

Screens: [landing-priced-desktop.jpg](screens/landing-priced-desktop.jpg), [landing-priced-phone.jpg](screens/landing-priced-phone.jpg), [landing-tour-desktop.jpg](screens/landing-tour-desktop.jpg), [landing-tour-phone.jpg](screens/landing-tour-phone.jpg), [landing-venue-desktop.jpg](screens/landing-venue-desktop.jpg), [landing-venue-phone.jpg](screens/landing-venue-phone.jpg); the whole page at [home-desktop.jpg](screens/home-desktop.jpg) and [home-phone.jpg](screens/home-phone.jpg).

## Landing: "Built on" logo row (`/` hero) — brace-built-on

A "Built on" row under the hero trust line: Solana, Phoenix, World, Privy, Polymarket, Hyperliquid and Kalshi (Kalshi only while `KALSHI_PUBLIC_DISPLAY` is on), each with its official mark, linked to its site. Same rig: local `next build && next start`, `node scripts/measure-ui.mjs <base> /`, Dec 4 2026, baseline `f151d8e` built in the same session and measured interleaved, two runs each.

| `/` | HTML gz | Server p50 | Client JS | CSS | LCP |
|---|---|---|---|---|---|
| Before (`f151d8e`) | 65.3–71.2 KB | 25–32 ms | 170.9 KB | 38.8 KB | 920–1016 ms |
| First cut, marks as inline SVG | 71.6–72.0 KB | 26–35 ms | 170.9 KB | 38.9 KB | 1028–1044 ms |
| After, marks as files | 62.5–67.9 KB | 25–28 ms | 170.9 KB | 38.9 KB | 1008–1024 ms |

**Reading it.**
- **HTML gz moves with live data**, by ±4 KB between runs of the same build, so measure the row itself: 2.0 KB raw, 0.4 KB gz of markup. The first cut inlined the vector marks, which put 6.9 KB raw (2.6 KB gz) into the HTML and the same again into the RSC payload, ahead of the hero's LCP. On the throttled phone that cost about 70 ms of LCP in four of four runs, so the marks moved to `public/brands/`.
- **Seven marks, 7.9 KB in all**, as immutable static files that cache across visits: five SVGs (0.4–2.4 KB) and two WebPs, World 2.5 KB and Kalshi 0.6 KB, because both brands publish raster icons only. No new client JS. The CSS grows by 0.1 KB.
- **No layout shift.** Every `<img>` has a fixed 18 px box (`object-fit: contain`). CLS is 0 at 1440, 390 and 320 px, and there is no horizontal overflow at any width (`scrollWidth − innerWidth = 0`).
- **LCP.** The LCP element is still the hero paragraph. The files version sits inside the baseline's run-to-run range.

Screens: [landing-built-on-desktop.jpg](screens/landing-built-on-desktop.jpg), [landing-built-on-phone.jpg](screens/landing-built-on-phone.jpg); the whole page at [home-desktop.jpg](screens/home-desktop.jpg) and [home-phone.jpg](screens/home-phone.jpg).

## Fresh pages on every return (app/_components/shell/Freshness.tsx) — brace-fresh-pages

**Report.** "When the page loads I see the old one; after a refresh I see the new one" (`/app`, Dec 4 2026).

**What was ruled out, on the live site.**
- **The prerendered shells are not stale.** Every page route is `◐` Partial Prerender with `initialRevalidateSeconds: false`. Each shell holds only static chrome and skeletons: every data read sits behind `requestNow()` (`connection()`) inside Suspense. A build-id watcher polled `/` and `/app` every 10 s through the `8d0d940` deploy. It got the old build (CDN age ~1,900 s) until the alias moved. From the first request after, it got the new build (`x-vercel-cache: PRERENDER`, age 0), and never the old one again.
- **The data is not stale on a first load.** `/markets` after 150 s with no traffic: the first load's stats were 4 s old, and two back-to-back loads matched. On a cold load of `/app`, the hero, Breaking moves, Most at risk, the ticker and the week ahead all arrive within ~630 ms of the request. Production `use cache` here is Next's in-memory handler, which treats entries past `revalidate` as missing; it does not serve stale-while-revalidate. Phoenix stats use a blocking TTL memo.
- **No deploy pinning.** No deployment id is embedded, so Skew Protection is off. A client navigation that meets a new build id becomes a full load (Next's `fetchServerResponse`).

**What was stale: arriving without asking the server.**
1. *Back/Forward inside the app.* Next restores its cached render and ignores the stale time (`segment-cache/bfcache.js`: "A back/forward navigation will disregard the stale time"). No `staleTimes` value changes this.
2. *Back/Forward from another site.* Chrome reuses the document from its back-forward cache or its HTTP cache: history loads skip revalidation even with `max-age=0, must-revalidate`. That document carries the data from the first visit.
3. *A tab left open,* including the address bar's "switch to tab". It is as old as its last load, possibly from an older deploy.

Measured on live `/markets` (Playwright Chromium, `backfwd.mjs`). Load ("0s ago"), go to `/events` through the app, wait 40 s, press Back: the same document comes back still reading "0s ago", while its data is 42 s old. From another site and Back: "0s ago" again, the first visit's HTML. Reload: "12s ago", a new render.

**Fix.** `Freshness` is mounted once in the root layout and renders nothing. It calls `router.refresh()` when a page comes back from history with data at least 30 s old (cases 1 and 2), or when a tab returns after at least 60 s hidden (case 3). It waits while a form field has focus. It reads the URL from `location` inside event handlers and tracks link navigations through the Navigation API (`navigate` events: a push, or a replace that changes the URL), never through `usePathname`/`useSearchParams`. The first version used those hooks under a root-layout Suspense, and on a cold server the CI e2e "market picker searches and switches markets" then left `/trade/BTC` with an empty `<main>` past its 30 s budget (4 of 4 runs; 4 of 4 passed without the component). Without the hooks it passes 4 of 4, and the full suite passes under `CI=1`. A refresh is one RSC request that replaces the data in place and keeps client state. If a deploy went live meanwhile, that response carries the new build id and Next loads the new deploy in full. The rules are pure functions in `app/_lib/freshness.ts`, with tests.

| Return | Before | After (local `next build && next start`) |
|---|---|---|
| In-app Back after 35 s | earlier render kept (no request) | 1 RSC request; "12s ago" → "0s ago", content re-read |
| Tab hidden 5 s | — | no request (alt-tab costs nothing) |
| Tab hidden 61 s | earlier render kept | 1 RSC request, content re-read |
| Back/Forward HTML from the HTTP cache | first visit's data | 1 RSC request on mount |

On live after the deploy (`2L5TmniRVHL9hhGDOLYoA`): in-app Back after 35 s went from "11s ago" to "0s ago" in the same document; `/app` hidden 61 s sent one refresh; the e2e test below passes against production and fails against the build before it. Without a Navigation API (older Firefox), every Back counts as stale: one extra refresh, never a stale page.

**Cost.**
- **Client JS:** under 1.5 KB gzipped, in the root layout's chunk (the compiled region measured 3.1 KB minified / 1.4 KB gzipped, neighbouring code included). No timers or polling: five event listeners, and one `setTimeout(0)` per Back/Forward.
- **Network, only on a stale return:** one RSC request (live: `/markets` 16 KB br, `/app` 17 KB br, streamed). A refresh also clears the router's prefetch cache, so in-view links fetch their App Shells again: 9 small requests on `/markets`, served from the CDN.
- **No change to first loads.** Shells still come from the CDN: TTFB 93–145 ms cold and 31–33 ms on reload across `/`, `/app`, `/markets`, `/events`, `/markets/predictions` and `/trade`; LCP 208–284 ms cold, 52–76 ms on reload. Server render and upstream calls are unchanged.

**Not changed, on purpose.** `staleTimes` stays at its defaults: dynamic 0 s, static 5 min. Within one deploy the shells it keeps hold no data, and across deploys Next already reloads on the build id change. Lowering it would only add prefetches. Rendering modes and `cacheLife` profiles are also unchanged, because the measurements above show first loads are current.

**Also seen while verifying (fixed separately in `8d0d940`).** After a client navigation from `/` into `/app`, the app header stayed at 0 px. Next keeps the landing mounted but hidden (React Activity, `display: none` on its root), so `body:has([data-marketing]) .app-header { display: none }` kept matching until a refresh.

## Trade identity: event deck, Predictions, nav (`/trade`, `/predictions`, `/markets`, `/app`) — brace-trade-identity

Same rig as above (local `next build && next start`). Before is `fd31c10`, measured first in this session. After is this branch, measured on a quiet machine. Later in the session the machine ran at a load average near 30 (other builds), and runs taken then are left out. `/predictions` is new.

**Routes** (`node scripts/measure-ui.mjs`, phone rig, LCP median of three cold loads)

| Route | HTML gz | Server p50 | Client JS | Render-blocking CSS | LCP |
|---|---|---|---|---|---|
| `/trade/SOL` | 29.4 → 33.1 KB | 18 → 19 ms | 254.3 → 261.8 KB | 17.8 → 20.1 KB | 848 → 848 ms |
| `/markets` | 38.9 → 41.0 KB | 14 → 21 ms | 163.0 → 163.2 KB | → 15.4 KB | 856 → 896 ms |
| `/app` | 37.5 → 40.9 KB | 18 → 24 ms | 164.0 → 164.2 KB | 17.0 → 18.3 KB | 840 → 876 ms |
| `/events` | 25.5 → 25.6 KB | 24 → 17 ms | 162.0 → 162.2 KB | 13.5 → 13.3 KB | 736 → 736 ms |
| `/predictions` | 31.3 KB | 26 ms | 162.2 KB | 15.8 KB | 824–912 ms |

**Terminal steady state** (`node scripts/measure-terminal.mjs`, 30 s on `/trade/SOL`, desktop)

| CPU | Script ms/s | Layouts/s | Style recalcs/s | Long tasks (30 s) | JS heap |
|---|---|---|---|---|---|
| 1x | 10.4 → 9.9–11.7 | 27.7 → 21.5–26.5 | 42.4 → 39.1–45.6 | 0 → 0 | 7.1 → 6.8–7.5 MB |
| 4x | 14.7 → 17.5–19.5 | 24.2 → 20.5–26.3 | 42.3 → 37.2–42.8 | 0 → 0 | 6.8 → 7.0–7.5 MB |

**Reading it.**
- **The deck first made the phone's LCP worse, and the fix brought it back to 848 ms.** The deck's summary line is the largest paint on a phone. Streamed in its own Suspense boundary after the terminal's data, it painted 0.3–1.5 s after the market (LCP 1116 ms). Now the deck's inputs load alongside the terminal's, and all of them are cached upstream (crowd board 60 s, calendar 5 min, markets). When they are in by the time the terminal is, the deck renders in the same flush (`app/trade/[market]/page.tsx`, a 40 ms grace period). Otherwise it streams as before, and the chart, book and ticket never wait on a prediction venue. Warm, the terminal and its deck arrive together in 35–300 ms.
- **The deck costs about 3–4 ms/s of script at 4x CPU, so roughly 1 ms/s at 1x.** Measured as an A/B on the same build, 20 s each, three runs, deck open against collapsed: 19.3–21.5 against 15.3–17.6 ms/s. That cost is the 1 Hz countdown and the price-target note. The note now follows the mark at three significant digits. Odds are scale-free for an isolated position, so the deck prices at the page's seed mark and does not re-render on a tick. There are no long tasks.
- **Client JS +7.5 KB on the terminal** (the deck component). The odds engine was already in the terminal bundle for the ticket.
- **HTML +3–4 KB gz** on `/trade/SOL`, `/markets` and `/app`: the deck, the event band, and the three prediction cards.
- **measure-ui's CSS column grew by 5–9 KB on every route.** Most of that is prefetch: the header now links Predictions, and prefetching `/trade/SOL` pulls in the deck's stylesheet. Render-blocking CSS changed only on the routes that gained a component: the deck (+2.3 KB) and the home prediction cards (+1.3 KB).
- **Unused CSS removed:** the old next-event chip in the terminal header.

## Portfolio: live position cards, withdraw, header account (`/portfolio`, `/app`, `/trade/SOL`) — brace-portfolio-fix

Same rig (local `next build && next start`, phone profile, LCP median of three cold loads). These are signed-in pages, so this branch adds `BOOK=<address>` to `scripts/measure-ui.mjs`; both columns are measured as the public wallet `J7cQ…NbrH`. Before is `d64d3e3` (main), after is this branch, measured back to back.

| Route | HTML gz | Server p50 | Client JS | CSS | LCP |
|---|---|---|---|---|---|
| `/portfolio` | 22.9 → 24.6 KB | 121 → 103 ms | 168.3 → 186.7 KB | 35.2 → 38.3 KB | 724 → 768–900 ms |
| `/app` | 45.0 → 47.7 KB | 27 → 28 ms | 165.6 → 187.0 KB | 36.9 → 39.9 KB | 864 → 848–1040 ms |
| `/trade/SOL` | 33.5 → 33.4 KB | 16 → 16 ms | 263.3 → 262.4 KB | 40.4 → 43.4 KB | 828 → 812–864 ms |

**Reading it.**
- **Client JS +18–21 KB on `/portfolio` and `/app`.** That is the live account: the browser reads Phoenix itself, with the `traderState` WebSocket and a 20 s poll. It also includes the position cards, and the liq-odds engine behind each card's "Liq odds through" chips. On `/app` it adds the account reader to the "Your book" section. The first cut was +27 KB. Three changes brought it down:
  - The trader-state parser moved to `lib/phoenix/parse.ts`, with no I/O, so the browser no longer bundles the market loader, the retry layer and the 75 KB markets snapshot.
  - The funds dialog (review, signing, wallet gate) loads only when Deposit or Withdraw is pressed. So does the Close/Reduce/TP-SL sheet.
  - The client islands go through one entry (`app/_components/portfolio/client.ts`). The bundler had copied the live-account code into two chunks.
- **The HTML is +1.7 KB gz.** The first cut sent every market's spec and the whole 30-day calendar to the live account: +8.4 KB on `/portfolio` and +6.3 KB on `/app`. Now a server read that holds positions sends only those markets and their next three releases. When a position opens in another market, the page re-renders once the server sees it. An empty or failed read still sends everything.
- **The terminal is unchanged.** It gained a Withdraw button that is always shown and the signer gate.
- **LCP moved within the rig's run-to-run spread.** The cards paint from the server's seed in the first flush; the browser's own read replaces it without a layout shift.
- **Phoenix reads.** The server still reads the account once per 15 s per wallet, through the shared cache. The browser reads it again from the trader's own IP: once on load and then on WebSocket nudges. That keeps the figures live, and keeps a rate-limited server from rendering an empty account. On a 429, or a 200 `{"error":"rate_limited"}`, the reader backs off from 2 s up to the 20 s poll, and honours `Retry-After` up to 60 s. Meanwhile the page keeps the last good copy and says Phoenix is throttling.
- **The `/trade/SOL` "before" server p50 on the older main (`67f95de`) measured 9.5 s.** That was a cold Phoenix markets read on the first fetch, not a regression. A rerun on `d64d3e3` gives 16 ms.

## Landing: live week, event types, data source marks, one headline (`/`) — brace-landing-polish

Events is now a live week (seven New York days, then the next events with countdown, impact, ET and local time and the perps each moves) above seven event-type cards. Data sources carries every publisher's official mark. One headline (`app/_lib/headline.ts`) feeds the h1, title, descriptions, OG card and footer. The hero trust row is gone.

Rig: local `next build && next start`, `node scripts/measure-ui.mjs <base> /` (390 px phone, 1.6 Mbps, 150 ms, 4x CPU), Dec 4 2026. Baseline is `ce10464`, exported and built in the same session. Both servers were measured interleaved, three runs each, on the final build.

| `/` | HTML gz | Server p50 | Client JS | CSS | LCP |
|---|---|---|---|---|---|
| Before (`ce10464`) | 67.4–69.2 KB | 27–41 ms | 173.2 KB | 46.8 KB | 1016–1032 ms |
| First cut | 75.1 KB | 24–36 ms | 173.4 KB | 48.0 KB | 1044–1064 ms |
| After | 73.8–74.0 KB | 25–40 ms | 173.4 KB | 48.1 KB | 1052–1068 ms |

**Reading it.**
- **No new data calls, no new client JS.** The week, the countdowns and the perps each event moves all read `home.calendar` and `home.markets`, which `getLanding` already had. The countdowns reuse `Countdown` (one shared 1 Hz clock) and the local times reuse `LocalTime`. Client JS moved by 0.2 KB of chunk regrouping. Server p50 is unchanged.
- **HTML +6.4 KB gz.** An A/B build (this branch with the old Data sources markup) put about 5 KB of that on Data sources and about 1.5 KB on Events. Data sources is static, and Next sends a static section three times: once in the HTML and in two copies of the RSC flight data (checked: each source line appears at three offsets in the response). So its 19 tiles cost about three times their markup.
- **Cut from the first cut (−1.1 KB gz HTML).**
  - A class-wide event now names its classes ("crypto, stocks, commodities and FX") instead of three ticker logos with "and 112 more". That says more and drops 18 hashed Phoenix logo URLs per response.
  - The 11 section icons moved to one cached sprite, `public/landing/icons.svg` (1.5 KB raw), so their path data is no longer sent three times in every response.
  - Reveal delays moved from inline styles to CSS.
- **LCP +30–50 ms.** The LCP element is still the hero paragraph. On warm runs its first paint lands about 20 ms after the response ends, so it moves with total bytes on the 1.6 Mbps link: the HTML, plus the CSS (+1.3 KB gz) and the sprite, which load in parallel. The A/B build without the new Data sources markup measured 1056–1076 ms, which is within this range. So no single part dominates, and the rest is the two sections being richer.
- **Images are lazy and sized.** The 14 new marks are local files in `public/brands/`: 13 WebPs at 64 px, 0.6–2.6 KB each (18.8 KB in all), plus the NYSE mark as a 0.2 KB SVG. They load only when Data sources scrolls into view, each in a fixed 34 px tile.
- **No layout shift.** CLS is 0 at 320, 390, 640, 768, 900, 1024, 1100, 1280 and 1440 px. There is no horizontal overflow at any of those widths (`scrollWidth − innerWidth = 0`). The Events and Data sources cards in each row have equal heights, so no card is left half empty.
- **CPU.** `pnpm bench` (`app/_lib/week.bench.ts`): `weekDays` over the 8-day calendar takes 0.013 ms with one shared `Intl.DateTimeFormat`, against 2.8 ms when a new formatter is made per row. `movesSummary` for six events against 115 markets takes 0.017 ms.

Screens: [landing-events-desktop.jpg](screens/landing-events-desktop.jpg), [landing-events-phone.jpg](screens/landing-events-phone.jpg), [landing-sources-desktop.jpg](screens/landing-sources-desktop.jpg), [landing-sources-phone.jpg](screens/landing-sources-phone.jpg), [landing-footer-desktop.jpg](screens/landing-footer-desktop.jpg), [landing-footer-phone.jpg](screens/landing-footer-phone.jpg) and the hero without the trust row at [landing-built-on-desktop.jpg](screens/landing-built-on-desktop.jpg) and [landing-built-on-phone.jpg](screens/landing-built-on-phone.jpg). Before: [before/landing-events-desktop.jpg](screens/before/landing-events-desktop.jpg), [before/landing-sources-desktop.jpg](screens/before/landing-sources-desktop.jpg). The whole page is at [home-desktop.jpg](screens/home-desktop.jpg) and [home-phone.jpg](screens/home-phone.jpg); the phone shot is now at 1x, because the page is too tall to encode at 2x.

## Brand: Brace Markets mark, icons and social cards — brace-markets-brand

Before is the live site at `303df50` (Dec 5 2026). After is this change: local measurements, confirmed byte-for-byte on https://brace-beta.vercel.app once `97e113f` deployed.

| What | Before | After | Change |
|---|---|---|---|
| `/favicon.ico` (every browser asks for it) | 15,086 B | 1,419 B (16, 32, 48 px PNGs) | −91% |
| `/icon.svg` | 765 B (a gradient coin) | 450 B (the tile, icon weight) | −41% |
| `/manifest.webmanifest`, `/apple-icon.png` | 404 | 658 B, 1,676 B | installable, iOS icon |
| All generated brand files together | — | 32.8 KB on disk; a page load fetches only the favicon it needs | |
| Home social card (`/opengraph-image`) | 57,468 B | 59,568 B | +4% (the lockup) |
| Social-card fonts read once per instance | 42,916 B (Instrument Sans ×2) | 86,240 B (Inter Tight 400/500/600) | +43 KB, once per cold instance, off the request path after that |
| Home social card render, warm (local dev, 5 runs) | — | 22–39 ms | |
| Header mark | CSS gradient coin + SVG, 5 elements | one SVG, 8 elements | |

**Design choices for speed:**
- Every icon is a static file generated ahead of time (`pnpm brand`), not an `ImageResponse` route, so tab and home-screen icons cost no function time. Vercel serves them with `max-age=0, must-revalidate`, so a repeat visit is a 304, not a re-download.
- The `.ico` holds PNG entries instead of the old bitmap ones, which is where most of the 91% went.
- The header mark is inline SVG. It adds no request and has no web-font dependency, so it paints with the shell. Each copy gets its own gradient id (`useId`), so the hidden app header on the landing can no longer blank the other copies.
- Tests: `app/_lib/brand.test.ts` (7 tests). Among them: the icon weight sits on whole pixels at 16 px, the committed SVGs match `brand.ts`, the `.ico` holds 16/32/48 PNGs, and each manifest icon exists at its stated size.

## Neutralize: the ticket as a decision, and no edge stripes (`/trade/SOL` dialog, `/w/…/n/…`) — brace-neutralize-redesign

The Neutralize ticket was rebuilt as one decision: the risk, the method (with a Recommended pick and its reason), before and after, a timeline, Advanced closed, and one pinned action bar. In the terminal it opens as a centred modal on desktop and a bottom sheet on phones, laid out by container queries. Separately, coloured edge stripes were removed from cards everywhere (position cards, the deck's picked event, the home and landing week cells, the OG card).

Rig: local `next build`, Dec 5 2026. The baseline is `303df50`, built in the same worktree. `pnpm bench` runs on the e2e seed: the cross SOL long, the Fed release and a 40-level live SOL book.

**CPU per control change** (`app/_components/trade/neutralize.bench.ts`, p50):

| | p50 | p99 |
|---|---|---|
| Before: leverage tick (`timeoutTicket`) | 0.150 ms | 0.276 ms |
| View only (recommend, rows, meter, verdict, timeline, bar) | 0.028 ms | 0.037 ms |
| After: leverage tick (`timeoutTicket` + view) | 0.178 ms | 0.321 ms |
| After: timing change (Timeout + Shield + view) | 0.463 ms | 0.619 ms |

- A leverage tick costs 0.028 ms more. It still fits in about 1% of a 60 Hz frame.
- Shield is priced next to Timeout so the method cards can show both plays' odds after and recommend one. It is memoized on its own inputs (amount, cut, restore), so it reprices only when timing changes, not on every slider tick.
- The view model builds no `Intl` formatters. It reuses the cached ones in `app/_lib/format.ts`.

**Bytes.** The ticket is lazy everywhere: a `dynamic(…, { ssr: false })` import in the terminal, and a route chunk on `/w/…/n/…`. It adds nothing to any page's first load.

| Neutralize client chunks | raw | gz |
|---|---|---|
| Before (`303df50`) | 40.9 KB | 14.7 KB |
| After | 54.7 KB | 18.5 KB |

| Neutralize CSS (source, gz) | Before | After |
|---|---|---|
| Ticket (`ticket.module.css`, plus `neutralize.module.css` after) | 1.8 KB | 4.1 KB |
| Dialog (`drawer.module.css`) | 0.7 KB | 1.0 KB |

- **+3.8 KB gz of JS.** This is the view model plus the new parts: the distance meter, the before-and-after table, the timeline, the method cards and the action bar.
- **No new requests.** Hedge and Floor quote exactly as before.
- **`CoverPanel` split.** It became a state hook and two views, so the buy button can live in the action bar. It still sends the same single quote call.
- **Smaller CSS.** `ticket.module.css` lost 24 dead selectors (the old two-column layout, tabs and grid), about 4 KB raw.
- **Edge stripes.** Removing them was CSS only and shrinks the payload. On the landing, four `data-peak` box-shadow rules and the attribute on each day cell are gone.

**Layout.**
- Checked at 1440×900, 1180×800 and 390×844 (phone sheet).
- There is no sideways overflow in the dialog at any of these sizes.
- No method label wraps or clips, and every event chip stays inside its row (the chips wrap).
- Every before-and-after figure fits its cell.
- The action bar stays on screen while the body scrolls.
- `e2e/neutralize-drawer.spec.ts` asserts all of this on desktop and on Pixel 7.

Screens: [neutralize-desktop.jpg](screens/neutralize-desktop.jpg), [neutralize-advanced-desktop.jpg](screens/neutralize-advanced-desktop.jpg), [neutralize-laptop.jpg](screens/neutralize-laptop.jpg), [neutralize-phone.jpg](screens/neutralize-phone.jpg), [neutralize-phone-plan.jpg](screens/neutralize-phone-plan.jpg). Before: [before/neutralize-desktop.jpg](screens/before/neutralize-desktop.jpg), [before/neutralize-laptop.jpg](screens/before/neutralize-laptop.jpg), [before/neutralize-phone.jpg](screens/before/neutralize-phone.jpg).

Edge stripes: [edges-portfolio-card.jpg](screens/edges-portfolio-card.jpg), [edges-trade-deck.jpg](screens/edges-trade-deck.jpg), [edges-landing-week.jpg](screens/edges-landing-week.jpg), against [before/edges-portfolio-card.jpg](screens/before/edges-portfolio-card.jpg), [before/edges-trade-deck.jpg](screens/before/edges-trade-deck.jpg), [before/edges-landing-week.jpg](screens/before/edges-landing-week.jpg).

## Landing: Proof references, no hackathon block, roadmap track (`/#proof`, `/#roadmap`) — brace-proof-refs

**What changed.**
- Proof has four live cards instead of two. The new cards are the 60-day calendar (`getCalendar`) and the crowd odds the landing already reads.
- Proof ends with six quoted references ([PROOF-REFERENCES.md](PROOF-REFERENCES.md)).
- The "Built during the hackathon" block is gone.
- The roadmap is a three-stage track.

**Work per request.**
- The calendar card adds one `getCalendar(now)` call, inside the existing Proof `Suspense` boundary. It reads the same cached event definitions the rest of the landing uses, so no new upstream API is called.
- The crowd card reuses `home.crowdTicker`, which is already fetched for the strip.
- The references and roadmap are static server markup: no client JS and no new requests.
- Six warm `GET /` on the local production build: 30–47 ms (median 35 ms).

**Bytes.** Before is the live site at `a547a00`; after is the local production build of this branch. Both were measured on December 5, 2026.

| | Before | After |
|---|---|---|
| `/` HTML (raw / gz) | 479.1 KB / 75.7 KB | 527.9 KB / 81.7 KB |
| Landing CSS chunk (raw / gz) | 57.8 KB / 11.0 KB | 61.7 KB / 11.7 KB |
| Client JS | — | unchanged (all new parts are server components) |

- About +6 KB gz of HTML. This is the text of the six references and two cards, which App Router sends twice (HTML plus the RSC payload).
- About +0.7 KB gz of CSS. The `.built*` and `.roadCol*` rules went out; the reference cards and the track came in.
- The live node's pulse is CSS only, and it stops under `prefers-reduced-motion`.

**Layout.**
- Checked at 1440×900 and 390×844.
- No sideways overflow.
- The track runs across on desktop and down the left on phones. It is never drawn on a card edge.
- The reference cards are 3 up from 1100 px, 2 up from 680 px and one column on phones. Each card reveals on its own as it scrolls in.

Screens: [landing-proof-desktop.jpg](screens/landing-proof-desktop.jpg), [landing-proof-phone.jpg](screens/landing-proof-phone.jpg), [landing-roadmap-desktop.jpg](screens/landing-roadmap-desktop.jpg), [landing-roadmap-phone.jpg](screens/landing-roadmap-phone.jpg). Before: [before/landing-proof-desktop.jpg](screens/before/landing-proof-desktop.jpg), [before/landing-proof-phone.jpg](screens/before/landing-proof-phone.jpg), [before/landing-roadmap-desktop.jpg](screens/before/landing-roadmap-desktop.jpg), [before/landing-roadmap-phone.jpg](screens/before/landing-roadmap-phone.jpg).

**Follow-up: no notes list, real images.**
- The numbered Notes list at the foot of the landing is gone. Each sourced figure now links its sources inline. The full list is kept in [PROOF-REFERENCES.md](PROOF-REFERENCES.md).
- The reference cards show real images in place of initials:
  - Kyle Samani's board photo from Forward Industries (1.2 KB WebP);
  - Toly's X profile picture (2.8 KB);
  - CoinGlass's own icon (0.7 KB).
- All three are self-hosted, fixed at 40 px, and not lazy, so they never shift the layout.

| | After the first change | After this follow-up |
|---|---|---|
| `/` HTML (raw / gz) | 527.9 KB / 81.7 KB | 526.2 KB / 81.7 KB |
| Landing CSS chunk (raw / gz) | 61.7 KB / 11.7 KB | 61.2 KB / 11.6 KB |
| Reference images | 2 marks | 2 marks + 4.7 KB of new WebP |

- Five warm `GET /` on the local production build took 55–104 ms. The same machine was busy with a parallel build, so these are not comparable with the 30–47 ms above.

Screens: [landing-problem-desktop.jpg](screens/landing-problem-desktop.jpg), [landing-problem-phone.jpg](screens/landing-problem-phone.jpg), [landing-footer-desktop.jpg](screens/landing-footer-desktop.jpg), [landing-footer-phone.jpg](screens/landing-footer-phone.jpg), and the updated [landing-proof-desktop.jpg](screens/landing-proof-desktop.jpg) and [landing-proof-phone.jpg](screens/landing-proof-phone.jpg).

## Events: the fixture list, analysed rows, data-heavy event cards (`/events`, `/e/[id]`, `/markets`) — brace-events-redesign

**What changed.**
- `/events` opens on the next two weeks: KPIs, a 14-day impact heat strip, and the next high-impact event opened up (countdown, one-line read, crowd with its 24 h move, past releases, open interest riding in, the markets it moves).
- Every row shows time and impact, the crowd or the forecast against the prior, the two markets it moves most, and the worst liq odds at a chosen leverage (`?lev=5|10|20|max`). A row opens into its analysis.
- The list shows the next two weeks. The rest of the 60 days is one link away (`?span=60`).
- The cards above `/markets` and the event page carry the same parts. The event page adds **How it moved after past releases**.
- The one-line read is `meaning()` in `app/_lib/eventinsight.ts`: deterministic, no model call.
- Every event surface has an Ask Brace AI slot (`app/_lib/ai.ts`). It stays off until the assistant ships.

Rig: local `next build`, Dec 5 2026. The baseline is `1d20f1a`, built and measured in the same worktree in the same session. Route numbers come from `scripts/measure-ui.mjs`: a 390 px phone at about 1.6 Mbps, 150 ms latency and a 4x CPU throttle. LCP is the median of five cold loads.

**Route budget.**

| Route | HTML gz | Server p50 | Client JS | CSS | LCP |
|---|---|---|---|---|---|
| `/events` before | 25.9 KB | 19 ms | 164.3 KB | 40.0 KB | 736 ms |
| `/events` after | 29.0 KB | 20 ms | 165.9 KB | 41.3 KB | 780–800 ms |
| `/events?cat=rates` before | 16.0 KB | 9 ms | 164.3 KB | 40.0 KB | 656 ms |
| `/events?cat=rates` after | 23.4 KB | 18 ms | 165.9 KB | 41.3 KB | 748–772 ms |
| `/e/fed-2026-12-09` before | 26.9 KB | 14 ms | 168.4 KB | 42.2 KB | 772 ms |
| `/e/fed-2026-12-09` after | 32.3 KB | 16 ms | 168.4 KB | 43.6 KB | 852 ms |
| `/markets` before | 41.5 KB | 15 ms | 165.4 KB | 41.0 KB | 856 ms |
| `/markets` after | 45.9 KB | 21 ms | 165.4 KB | 42.4 KB | 880 ms |

**Row analysis on demand.**
- The first cut rendered every row's analysis into the page: 105.5 KB gz of HTML and a 0.90 s cold render.
- Rows now ship their summary line only. The analysis is rendered on the server the first time a row opens (`app/events/actions.tsx`, read-only, the id checked against the calendar).
- One open transfers 1.4–2.4 KB gz and takes 84–130 ms on localhost, including the click and the render.
- Rows opened before hydration load on mount. If the server does not answer, a row still links to its event page.
- The client cost is `LazyRow` and the action stub: +1.6 KB of JS.

**Where the LCP went.**
- On `/events` the LCP element is the subtitle in the static shell, so first paint is bounded by the blocking CSS.
- The 3.1 KB gz of extra HTML and 1.3 KB of extra CSS share the throttled link with that CSS. Laying out the strip and the featured card costs about 30 ms of CPU at 4x.
- Days below the fold use `content-visibility: auto`. In an A/B that hid each section in turn, the list then cost nothing at first paint.
- Row summaries name their two markets in text, without logos. The logos' hashed CDN URLs were 2.2 KB gz across HTML and the RSC payload, plus about 45 image requests on load.
- On `/e/[id]` the LCP element is now the one-line read. It streams in the same chunk as the note it replaced, behind 5.4 KB gz more HTML (past releases, the read, the crowd's day move).

**Server CPU** (`app/_lib/eventshub.bench.ts`: 66 calendar rows, the 18-market fixture, p50):

| | p50 | Engine calls |
|---|---|---|
| Before: hub join, cold (lead market at 20x, near rows) | 20.2 ms | 8 |
| Before: warm | 0.06 ms | — |
| After: `buildHub`, cold (4 markets per row, the full 5x–max ladder) | 101 ms | 37 |
| After: warm | 0.17 ms | — |
| One engine call (`eventRiskFor`, SOL) | 2.75 ms | 1 |
| `meaning()`, one row | 0.0006 ms | — |
| `weekStrip()`, 14 days | 0.034 ms | — |

- **Engine memo.** `riskThrough` is keyed by market, margin tiers and event kind, not by row and date. Two jobs reports a week apart now share one engine result. That took the cold join from 310 ms (119 engine calls) to 101 ms (37).
- **Warming.** `warmPerps` fills the memo in 8 ms slices with `setImmediate` between them, so a cold instance never blocks the event loop for the whole join.
- **Memo size.** It holds one entry per market, tier set and event kind: 37 after a cold join on the 18-market fixture, against a 4,000 cap.
- **Network.** The page makes one crowd read per catalog key, and the leader's Polymarket history only for events in the next two weeks. Both are cached across visitors (60 s and 5 min).

**Layout.**
- Checked at 1440×900 and 390×844, with a row open. No sideways overflow. `e2e/shell.spec.ts` asserts this with a row open.
- On phones the strip scrolls sideways and the row summary stacks as time and countdown, title, then moves and liq.
- Selected and today states use a full hairline and tint, never an edge stripe.

Screens: [events-desktop.jpg](screens/events-desktop.jpg), [events-phone.jpg](screens/events-phone.jpg), [events-top-desktop.jpg](screens/events-top-desktop.jpg), [events-top-phone.jpg](screens/events-top-phone.jpg), [events-row-desktop.jpg](screens/events-row-desktop.jpg), [events-row-phone.jpg](screens/events-row-phone.jpg), [event-desktop.jpg](screens/event-desktop.jpg), [event-phone.jpg](screens/event-phone.jpg), [markets-band-desktop.jpg](screens/markets-band-desktop.jpg), [markets-band-phone.jpg](screens/markets-band-phone.jpg), [markets-desktop.jpg](screens/markets-desktop.jpg), [markets-phone.jpg](screens/markets-phone.jpg). Before: [before/fixtures-events-desktop.jpg](screens/before/fixtures-events-desktop.jpg), [before/fixtures-events-phone.jpg](screens/before/fixtures-events-phone.jpg), [before/fixtures-event-desktop.jpg](screens/before/fixtures-event-desktop.jpg), [before/fixtures-event-phone.jpg](screens/before/fixtures-event-phone.jpg), [before/fixtures-markets-desktop.jpg](screens/before/fixtures-markets-desktop.jpg), [before/fixtures-markets-phone.jpg](screens/before/fixtures-markets-phone.jpg).

## Events: the next two weeks as a heat calendar (`/events` top block) — brace-twoweeks-strip

**What changed.**
- The KPI row became four stat cards tied to the strip. They show the high-impact events by name, the busiest day, the riskiest event (the whole card links to it) and what touches your book.
- The 14 equal tiles became two week rows of seven days, with weekends narrowed. Each day has:
  - a heat fill in four steps (`heatLevel()` in `app/_lib/eventinsight.ts`), with a legend;
  - its top two events, each with its ET time and impact bars;
  - its high-impact count and how many more events it holds.
- Picking a day filters the list to that day with `?day=`. That is a server render through a `Link` with `prefetch={false}`, so it ships no new client code. The 14 day links never prefetch.
- On phones the strip is a seven-column heat calendar, with no sideways scroll.

Rig: local `next build`, Dec 5 2026, the same rig as the section above. The baseline is `57f7a17`, built and measured in the same worktree in the same session. LCP is from `scripts/measure-ui.mjs`: the median of three cold loads on a throttled 390 px phone.

| Route | HTML gz | Server p50 | Client JS | CSS | LCP |
|---|---|---|---|---|---|
| `/events` before | 29.3 KB | 21–85 ms | 165.9 KB | 41.3 KB | 784–788 ms |
| `/events` after | 30.6 KB | 17 ms | 166.0 KB | 42.2 KB | 792 ms |
| `/events?cat=rates` before | 23.4 KB | 15–35 ms | 165.9 KB | 41.3 KB | 768–772 ms |
| `/events?cat=rates` after | 24.7 KB | 27 ms | 166.0 KB | 42.2 KB | 804 ms |
| `/events?day=2026-12-09` (new) | 24.5 KB | 11 ms | 166.0 KB | 42.2 KB | 804 ms |

- **HTML +1.3 KB gz.** Each day now carries its two events' times and impact glyphs. The stat cards add their sub-lines, and the week rows add their labels.
- **CSS +0.9 KB.** This is the heat ramp, the cards, and the phone calendar.
- **Client JS +0.1 KB.** The strip and the cards are server components. The only new client code is the `Link` references.
- **LCP.** It is within this rig's ±60 ms run-to-run noise. The LCP element is still the page subtitle in the static shell.
- **Server p50.** It swings with machine load: the same baseline build read 21 ms in one run and 85 ms in another.
- **A picked day is the lightest view of the page.** It renders one day's rows and skips the "Released in the last day" group.
- **Server CPU** (`app/_lib/eventshub.bench.ts`). `weekStrip()` for 14 days is 0.037 ms p50 before and after. The extra fields (heat step, time and id of the top two) cost nothing measurable, and the top list shrank from three events to two.

**Layout.** Checked at 1440×900 and 390×844, signed out and with a saved book, and with a day picked. No sideways overflow at either width. `e2e/shell.spec.ts` covers the two week rows, the legend, picking a day and clearing it.

Screens: [events-top-desktop.jpg](screens/events-top-desktop.jpg), [events-top-phone.jpg](screens/events-top-phone.jpg), [events-strip-desktop.jpg](screens/events-strip-desktop.jpg), [events-strip-phone.jpg](screens/events-strip-phone.jpg), [events-day-desktop.jpg](screens/events-day-desktop.jpg), [events-day-phone.jpg](screens/events-day-phone.jpg), [events-desktop.jpg](screens/events-desktop.jpg), [events-phone.jpg](screens/events-phone.jpg), [events-mine-desktop.jpg](screens/events-mine-desktop.jpg), [events-mine-phone.jpg](screens/events-mine-phone.jpg). Before: [before/events-strip-desktop.jpg](screens/before/events-strip-desktop.jpg), [before/events-strip-phone.jpg](screens/before/events-strip-phone.jpg).

## App home: "How it moves your markets" (`/app` hero) — brace-moves-markets

The hero's market block was four tall cards and a fifth summary card in one row, with the risk shown only as coloured text. It is now a 2 × 2 grid of tight market cards. Each card has the logo, symbol and price, the typical move as a ± band, and the liq odds as the lead number with a four-step meter and a word (Low, Watch, High, Severe). A 5x / 10x / 20x toggle sits above the grid. Beside the grid, a separate summary shows the count and open interest of every market the event moves, with the Event details button. When Phoenix stats do not answer, open interest reads "unavailable" instead of "$0.00" (`app/_components/home/MovesPanel.tsx`).

**Design choices measured.**
- **The toggle ships no JavaScript.** It is three radio inputs per slide, and the stylesheet (`:has`) shows the checked leverage. All three leverages come from the engine's memoised ladder (`perpLines`), the same `riskThrough` result the old 20x read already paid for. Client JS on `/app` is unchanged, 187.2 → 187.1 KB.
- **One pass over the markets per event instead of two.** Before, `getHome` ran `movedMarkets` once for the count and open interest and again inside `lines()`. Now `moveLines` takes the top four, the count and the open interest from one `rankMoved` pass.
- **The meter is drawn in CSS from the band** (one element and a pseudo-element), not four elements per reading. Repeated per-leverage tooltips were dropped; the panel's footnote says once what ± and the odds mean.

**CPU** (`pnpm bench`, `app/_components/home/moves.bench.ts`, recorded Phoenix fixtures, the six carousel events). The machine was at a load average of about 24 (other builds), so the means are noisy and the p50s are the fairer read.

| Case | p50 ms | p99 ms |
|---|---|---|
| Hero join, 6 events, cold memo: before → after | 159 → 170 | 235 → 254 |
| Hero join, 6 events, warm: before → after | 0.031 → 0.018 | 0.65 → 0.50 |
| `MovesPanel` server render, 6 slides | 4.3 | 53 |

Cold is the odds engine itself (about 25 ms per uncached market), and it is the same work before and after: the ladder is a byproduct of the call the 20x read made. Warm, the single pass is faster.

**Route** (`node scripts/measure-ui.mjs`, phone rig, local `next build && next start`, base `57f7a17` built and measured in the same session)

| `/app` | HTML gz | Client JS | CSS | LCP |
|---|---|---|---|---|
| Before (`57f7a17`) | 40.6 KB | 187.2 KB | 41.3 KB | 1040 ms |
| After | 44.5 KB | 187.1 KB | 42.3 KB | 1004–1036 ms |

**Reading it.**
- **HTML.** The six panels are 25 KB raw and 1.6 KB gzipped in the page's HTML, and about as much again in the RSC payload. The page has six panels because the carousel renders every slide on the server. The rest of the +3.9 KB is live-data drift between runs: the crowd cards and ticker change from minute to minute.
- **CSS +1 KB** (`moves.module.css`). The old card rules were removed from `home.module.css`.
- **LCP** is within the rig's spread. The hero's largest paint is the event title, above this block.

## Source marks instead of coloured dots (every page) — brace-source-logos

Every label that names a source, venue or data provider now shows its official mark: the Predictions venue chips, crowd lines and "Open on …" links, event rows and source buttons, the event page's crowd and outcome tags, the trade header and event deck, the Kalshi board, the app's crowd ticker and status bar, and the landing's crowd strip and figure citations. It is one server component, `SourceBadge` (app/_components/SourceBadge.tsx), plus one resolver, `brandFor` (app/_lib/brands.ts). The resolver maps a registry key, a crowd source id or the name as the data spells it ("Federal Reserve G.17", "Phoenix market (SPCX)", "DefiLlama unlocks") to a brand. Five marks are new: Jupiter, US Treasury, EIA, Swiss National Bank and Bank of Canada. Decorative dots before labels are gone: the venue dots, the band-chip dots, the landing step and hero pill dots, and the Neutralize status dots other than "live". Live indicators stay.

Same rig as above: local `next build && next start` on Dec 5 2026, baseline `57f7a17` built in the same session. `node scripts/measure-ui.mjs` is the phone profile. Mark counts and CLS come from a Playwright pass at 1440 and 390 that scrolls each page to the bottom.

| Route | HTML gz before → after | Client JS | Mark files (req, bytes) | Marks on page | LCP before → after |
|---|---|---|---|---|---|
| `/predictions` | 31.4 → 32.4–32.6 KB | 164.3 → 165.7 KB | 0 → 5, 5.1 KB | 0 → 81 | 824 → 792–832 ms |
| `/events` | 29.3 → 29.9 KB | 165.9 → 167.3 KB | 0 → 5, 5.4 KB | 0 → 19 | 800 → 804–848 ms |
| `/trade/SOL` | 34.1 → 34.2–34.3 KB | 262.5 → 264.3 KB | 0 → 6, 6.3 KB | 0 → 10 | 864 → 868–908 ms |
| `/` | 79.4 → 80.2–81.3 KB | 173.6 → 174.9 KB | 8 → 9, 9.5 → 10.9 KB | 30 → 63 | 1060 → 1048–1064 ms |

**Reading it.**
- **A page fetches each mark file once.** /predictions shows 81 marks from 5 files, 5.1 KB in all. They are immutable static files that cache across pages. Every `<img>` carries width and height, and CSS sizes it to the text (`height: 1.15em`, `width: auto`), so its box is reserved before the file loads. The marks add no layout shift: CLS is unchanged on /predictions, /events, /e and /app at both widths, and horizontal overflow is 0 everywhere. (/events keeps its earlier 0.22 at 1440, from before this change.) CLS on /trade/SOL at 1440 ranged from 0.01 to 0.09 across four runs. The baseline was measured once, at 0.007. Logging the shift sources on this build shows only the live-ticking header stats and order-book rows moving sideways, never a mark.
- **HTML.** A badge is about 100 bytes of markup. The first cut used a CSS module and `decoding`/`data-*` attributes and cost 140 bytes. The shipped badge uses two short global classes (`sb`, `sm`) and is very repetitive, so it gzips well: +1.0 KB gz on /predictions for 81 marks, and +0.6 KB on /events. HTML gz otherwise moves with live data by several KB between runs.
- **Client JS +1.3–1.8 KB gz.** The brand table and resolver ride in the shared header chunk, because two client components use them: the account menu ("Phoenix equity") and the trade event deck. Splitting the table per use would duplicate the data. The table is 27 entries.
- **Server time** swung from 43 to 242 ms on the same build across runs, because the machine was loaded by parallel lanes. The bench below shows the render cost directly.
- **Bench** (`pnpm bench`, app/_lib/brands.bench.ts), 60 source names as an events page spells them:

| case | p50 ms |
|---|---|
| resolve 60 names, uncached prefix scan (baseline) | 0.0087 |
| resolve 60 names, `brandFor` memo (shipped) | 0.0030–0.0045 |
| renderToString 60 plain names (before) | 0.20 |
| renderToString 60 `SourceBadge`s (after) | 0.80–0.84 |

That is under 1 ms of server render for a page's worth of marks.

Screens (desktop and phone): [venue chips](screens/sources-predictions-venues-desktop.jpg) ([phone](screens/sources-predictions-venues-phone.jpg)), [prediction card](screens/sources-predictions-card-desktop.jpg), [sources footer](screens/sources-predictions-foot-desktop.jpg), [event row crowd line](screens/sources-events-crowd-line-desktop.jpg) ([phone](screens/sources-events-crowd-line-phone.jpg)), [event source buttons](screens/sources-events-rows-desktop.jpg), [event page crowd](screens/sources-event-crowd-desktop.jpg), [event source](screens/sources-event-source-desktop.jpg), [trade header](screens/sources-trade-header-desktop.jpg), [trade deck](screens/sources-trade-deck-desktop.jpg) ([phone](screens/sources-trade-deck-phone.jpg)), [Kalshi board](screens/sources-kalshi-board-desktop.jpg), [app crowd](screens/sources-app-crowd-desktop.jpg), [status bar](screens/sources-status-bar-desktop.jpg), [landing crowd strip](screens/sources-home-crowd-desktop.jpg), [landing proof](screens/sources-landing-proof-desktop.jpg).

## Brace AI (lib/ai, /api/ai/chat, the event slot) — brace-ai

**What changed.**
- Brace AI, an in-app assistant ([AI.md](AI.md)), off unless `BRACE_AI_ENABLED`.
- With the flag on there are three ways in: a header button (a floating button on phones), the Ask Brace AI slot on every event surface (`app/_lib/ai.ts`), and Ask about SOL on market pages.
- No page markup changed. The slot stays the "Soon" chip while the flag is off.

**Method.**
- Before is `origin/main` at `57f7a17`. After is this branch, with the flag off at build and run time (the production configuration) and with it on.
- All three are local production builds measured with `node scripts/measure-ui.mjs` on December 5, 2026.
- The machine was shared with other builds: load average about 9 for main, 14 for off and 21 for on. LCP differences under about 80 ms, and all server timings, are noise here.

| Route | `origin/main`: HTML gz / CSS / JS / LCP | Flag off | Flag on |
|---|---|---|---|
| `/events` | 29.3 KB / 41.3 KB / 165.9 KB / 812 ms | 29.3 / 41.6 / 166.5 / 800 | 29.5 / 44.2 / 172.7 / 808 |
| `/markets` | 48.5 / 42.4 / 165.3 / 900 | 48.8 / 42.6 / 165.9 / 808 | 45.8 / 45.3 / 172.2 / 916 |
| `/e/fed-2026-12-09` | 29.5 / 43.6 / 168.4 / 824 | 29.6 / 43.8 / 169.0 / 824 | 29.8 / 46.5 / 175.2 / 840 |
| `/markets/SOL` | 30.9 / 41.3 / 165.2 / 788 | 30.9 / 41.6 / 165.8 / 872 | 31.3 / 44.2 / 172.1 / 892 |
| `/app` | 41.6 / 41.3 / 187.1 / 1000 | 41.4 / 41.6 / 187.8 / 984 | 41.8 / 44.2 / 194.0 / 1060 |

**Flag off.**
- No AI markup, and `/api/ai/chat` answers 404.
- Two costs still ship on every page:
  - **+0.6 KB of JS:** the launcher module. The layout imports it, and Next ships a client component a server component imports even when it renders nothing (`next/dynamic` from a server component does not split it).
  - **+0.3 KB of CSS:** the launcher rules in `pro.css`, kept global so they need no request of their own.
- HTML differences are live data (the `/markets` list changes by the minute).

**Flag on.**
- The panel is a lazy chunk: 6.1 KB gz JS and 2.4 KB gz CSS. It loads on first open or on `requestIdleCallback`, which is the +6 KB JS and +2.7 KB CSS in the table, and it never blocks LCP.
- The "Sources:" line under each answer (official marks through `SourceBadge`) added 0.4 KB to that chunk (5.7 → 6.1 KB). The brand registry it uses is the chunk the pages already load for their own marks, so it costs nothing more.

**Rebased on `6193d21`** (main after its source marks; the same build and measuring, at load average 26 for off and 22 for on). Main's `/events` is 167.3 KB of JS in its own section above; JS and CSS bytes are deterministic, so they compare across sessions:

| Route | Flag off: HTML gz / CSS / JS / LCP | Flag on |
|---|---|---|
| `/events` | 31.3 / 43.3 / 168.0 (main 167.3) / 856 | 31.5 / 46.0 / 174.3 / 880 |
| `/markets` | 46.2 / 44.4 / 167.3 / 956 | 46.4 / 47.1 / 173.7 / 1172 |
| `/e/fed-2026-12-09` | 30.0 / 45.6 / 170.4 / 912 | 30.3 / 48.3 / 176.7 / 856 |
| `/markets/SOL` | 31.0 / 43.3 / 167.2 / 880 | 31.4 / 46.0 / 173.6 / 868 |
| `/app` | 45.3 / 43.3 / 189.1 / 1076 | 45.5 / 46.0 / 195.5 / 1068 |

- The deltas hold on the new base: off is +0.7 KB of JS on `/events` (the launcher), on is +6.3 to +6.4 KB more (the lazy panel).
- Flag off on this build: `/api/ai/chat` answered 404, the slot rendered as the "Soon" chip, and no AI button rendered.
- The slot becomes a button: 0.1–0.3 KB more HTML where it renders.

**Per question, server side.** `pnpm bench lib/ai` (115 markets, 300 calendar rows, model excluded), measured at load average 22:

| case | p50 ms | p99 ms |
|---|---|---|
| parseChatRequest (15 turns, 21k chars) | 0.026 | 0.126 |
| rate limiter check (20k distinct clients) | 0.0003 | 0.0018 |
| toMessages + buildParams (15 turns) | 0.050 | 1.30 |
| parseMarkdown (900-char answer with a table) | 0.009 | 0.199 |
| hypotheticalOdds | 0.0008 | 0.006 |
| tool list_events (60 days, 40 rows of 300) | 0.46 | 7.47 |
| tool list_events (default) | 0.15 | 4.17 |
| tool list_markets (top 25 of 115) | 0.16 | 5.18 |
| tool get_market | 0.03 | 0.44 |

- On a quiet machine the same p50s were 2 to 4 times lower: for example `list_events` with 40 rows took 0.15 ms.
- Brace's own work per question stays under 1 ms at p50. An answer takes 8 to 16 s, nearly all of it the model.

**Model input.**
- **Cached prefix:** the system prompt and seven tools, 11,308 characters (about 2.8k tokens), identical on every request.
- **Tool results:** `get_market` is about 220 tokens and `list_events` (default) about 1.9k. `list_events` with 40 rows, the cap, is about 3.4k, and `get_event` about 2k, with `pastReleases` adding about 650 characters.
- **Hard limits per question:** whole-row trimming at 14k characters per result, 6 calls per step, and 60k characters of results.

**Live runs** (`claude-sonnet-5-5`, effort low):

| Question | Rounds | Tool calls | Cache read | Cache write | Uncached input | Output | Server time |
|---|---|---|---|---|---|---|---|
| The slot's own question on the Fed decision | 2 | `get_event`, `my_positions` | 4.7k | 7.8k (first request after the prompt changed) | 6 | 770 | 8.7 s |
| The smoke test, first question | 3 | 4 | 14.1k | 1.8k | 8 | 775 | — |
| The smoke test, second question | 2 | — | 8.9k | — | 6 | 554 | — |
| The slot's question again, after the rebase (answer ends with its Sources line) | 2 | `get_event`, `my_positions` | 4.7k | 7.8k | 6 | 817 | 8.9 s |

Screens:
- [ai-panel-desktop.jpg](screens/ai-panel-desktop.jpg): `/events`, opened from the featured event's slot.
- [ai-panel-empty-desktop.jpg](screens/ai-panel-empty-desktop.jpg): `/e/fed-2026-12-09`, with the slot's question filled in and not yet sent.
- [ai-panel-sources-desktop.jpg](screens/ai-panel-sources-desktop.jpg): the end of the same answer, with its cards and the "Sources:" line as official marks.
- [ai-panel-phone.jpg](screens/ai-panel-phone.jpg): `/markets/SOL`.

## Brace AI: thinking shows a clock and the step being read (`app/_components/ai/Thinking.tsx`) — brace-ai-thinking

**What changed.**
- The pill chips with coloured dots are gone. While an answer is pending, the panel shows `AgentProgress` ("Thinking 2.2s", a soft shimmer on the label, a live clock) over `ReasoningText`, the step being read now ("Opening the event"), each new step coming in as a letter-by-letter cascade. Before the first step it cycles "Reading the request", "Working through the details", "Preparing the answer". Once text streams, the label reads "Writing".
- Once done, the steps collapse to one quiet line, "Used 4 sources · 9.6s", a `<details>` that opens to the steps and the sources' official marks.
- `ReasoningText` also has `swap` and `scramble` variants. Every transition stands still under `prefers-reduced-motion`. There are no new dependencies.

**Method.** A local production build with `BRACE_AI_ENABLED=1`, `pnpm start`, and the Fed event page's "Which Phoenix markets does it move most?" asked live (`claude-sonnet-5-5`) in headless Chromium, on December 5, 2026, at load average about 15.

**Runtime cost.**
- **Clock:** one `setInterval` at 100 ms that writes its own text node, so ticking never re-renders React. It stops when the answer ends.
- **Cascade:** one CSS animation per letter, at most 600 ms of stagger, on a remount only when the step changes: a few per answer.
- **Scramble** (when chosen): one rAF loop of 450 ms per phrase that writes the DOM about 30 times a second, not every frame.
- `pnpm bench app/_components/ai`:

| case | p50 ms | p99 ms |
|---|---|---|
| formatElapsed (clock tick) | 0.0001 | 0.0004 |
| scrambleFrame (27-char step, mid-transition) | 0.0003 | 0.0016 |
| summaryLine | 0.0002 | 0.0004 |

**Bytes.** The panel stays a lazy chunk that loads on first open or when idle. It grew from 6.1 KB to 7.6 KB gz JS and from 2.4 KB to 2.8 KB gz CSS (the before figures are from the Brace AI section above; chunk bytes are deterministic, so they compare across sessions). Pages that never open the panel pay nothing more.

Screens:
- [ai-thinking-live.jpg](screens/ai-thinking-live.jpg): 2.2 s into the answer, reading the event.
- [ai-thinking-done.jpg](screens/ai-thinking-done.jpg): the same kind of answer done, with its summary line opened.

## Predictions: the lead question, the reader panel, every question as a list (`/predictions`) — brace-predictions-page

Local `next build && next start` on this laptop, measured the same session, A then B. A is `origin/main` at `3c5354f`; B is this branch rebased on it. Both were run at a load average of 6–14. The machine is shared, so other workers' builds were running.

**Route** (`node scripts/measure-ui.mjs`, phone rig, LCP median of three cold loads, three runs each)

| | HTML gz | Server p50 (warm) | Client JS | CSS (incl. prefetch) | LCP |
|---|---|---|---|---|---|
| A `/predictions` | 32.9–33.0 KB | 18–28 ms | 166.3 KB | 43.3 KB | 804–848 ms |
| B `/predictions` | 53.7–53.8 KB | 26–50 ms | 169.1 KB | 45.8 KB | 936–944 ms |
| A `/app` | 44.2–44.3 KB | 25–58 ms | 189.1 KB | 43.3 KB | 1016–1044 ms |
| B `/app` | 44.3 KB | 26–33 ms | 191.8 KB | 47.4 KB | 924–948 ms |

**Cold path** (a fresh `next start`, then the first request, streamed; the ms at which each part arrived):

| | Lead card | Its chart | The list | Whole page |
|---|---|---|---|---|
| First cut: one boundary, the list's history awaited before anything | 5329 ms | 5329 ms | 5490 ms | 5499 ms |
| Shipped: the chart, the 24 h change and the list stream in their own boundaries | 2096 ms | 2175 ms | 2634 ms | 2645 ms |
| Warm (any later view) | 55 ms | 62 ms | 62 ms | 65 ms |

**Reading it.**
- **LCP is the page header's paragraph, which is in the static shell.** It paints at first contentful paint, so the body's size does not move it. The +90–130 ms is render-blocking CSS: the page now loads its own sheet (`explorer.module.css`, 5.0 KB gz) and the shared events parts (`parts.module.css`, 4.2 KB gz). The parts sheet comes with `Delta`, `Spark` and the `AskBrace` slot, which the Brace AI contract makes the one entry point. The old page sheet (about 2.2 KB gz as source) no longer loads here. A single-shot baseline taken earlier at a load average of 22 read 876 ms.
- **HTML +21 KB gz** buys three things:
  - the lead card's chart, depth tiles, venue tiles and a perps table carrying all four leverages (the toggle is CSS, so every leverage ships);
  - every question as a row with its week sparkline (28 points);
  - row bodies with every outcome, venue and action.

  App Router ships each row twice, as markup and as RSC payload. The first cut repeated each row's perps in the body; dropping that saved about 1.5 KB gz.
- **Client JS +2.8 KB:** `QuestionExplorer`, which filters and sorts the server-rendered rows (rows arrive as `ReactNode` props, so no row markup is client code). The view transitions use the browser API, with no library.
- **`/app` is unchanged in code.** Its CSS and JS columns grew only because the header prefetches `/predictions`. Its own sheet `predictions.module.css` lost the page-only rules (strip, chips, explainer, sections), and its LCP sat inside the noise.
- **History reads:** each question's favourite costs one CLOB read, `use cache`'d per token for 5 minutes across visitors (`crowdHistory`). A cold list fans out at most 6 at a time and waits at most 2.5 s; what is still loading renders without a trend that once and comes from the cache next time. The lead card waits on none of it: its chart (3 tokens) and 24 h change stream separately, behind a chart-sized shimmer. That took the cold lead from 5.3 s to 2.1 s; most of what is left is the crowd board, calendar and markets reads, which were cold before this change too.
- **Gamma fields:** reading 24 h volume, liquidity, rules and the resolution source added no new upstream calls. They come in the same event response Brace already fetched. Rules are cut to the first paragraph, at most 320 characters, before they ship.

- **Moving to the shared motion primitives** (`2782e9d`, after main gained `app/motion.css`) cost client JS 169.1 → 170.1 KB (`<Ticker>` on the strip and depth figures) and CSS 45.8 → 46.9 KB including prefetch. The page's own keyframes went away. Measured on that build at a load average of 20–25: HTML 53.8 KB, LCP 1024–1044 ms, and on a cold start the lead at 3.8 s and the list at 5.6 s. Those are not comparable with the A/B above (load 6–14) and are recorded only as what this machine showed.

Screens: [predictions-desktop.jpg](screens/predictions-desktop.jpg), [predictions-phone.jpg](screens/predictions-phone.jpg).

## Trade event deck: heat table, crowd 24 h move, OI at risk (`/trade/[market]` deck) — brace-trade-deck

The deck above the Phoenix market was redesigned (see [DESIGN-FRAMER.md](DESIGN-FRAMER.md), "Trade event deck"). It now holds:
- a Long/Short × leverage heat table that always includes the ticket's own leverage;
- a "What this means" summary;
- the crowd lead's 24 h move and week sparkline (Polymarket history);
- the Phoenix open interest in this market riding into the event, and the part above 25% liq odds (the stored venue scan);
- price-target chips with odds fills;
- an aligned 14-day list with a summary foot.

Picking an event swaps the cards in place.

**How it was measured.** A/B in one session on one machine (load average 8–20 from other sessions):
- **A:** `main` at `ebf3bf6`.
- **B:** this branch.
- Both were run as `pnpm build && pnpm start`.
- `scripts/measure-deck.mjs` is new. It times a click on a "Next 14 days" row to the next frame, as the median and p90 of 15 picks, at 1600 × 1000 with reduced motion. It also counts the deck's DOM nodes.
- `scripts/measure-terminal.mjs` gives the steady-state script cost over 30 s of a live Phoenix stream.
- `scripts/measure-ui.mjs` gives the bytes.

| | Pick an event, 1x CPU | Pick an event, 4x CPU | Deck DOM nodes | Script ms/s, 1x / 4x | Long tasks |
|---|---|---|---|---|---|
| A | 8.3 ms (p90 19.2) | 15.4 ms (p90 21.4) | 173 | 6.5 / 26.8 | 0 |
| B | 6.8 ms (p90 14.3) | 21.7 ms (p90 27.4) | 229 | 7.7 / 24.7 | 0 |

Earlier B runs in the same session read 6.4–10.3 ms at 1x and 20.5–25.9 ms at 4x.

| | `/trade/SOL` HTML gz | `/trade/ETH` HTML gz | Route client JS | Deck JS chunk gz | Deck CSS gz |
|---|---|---|---|---|---|
| A | 34.6 KB | 34.8 KB | 269.9 KB | 24.3 KB | 2.6 KB |
| B | 35.6 KB | 35.9 KB | 270.7 KB | 26.2 KB | 4.0 KB |

**Reading it.**
- **A pick still costs under one frame on a laptop, and about a frame and a half at 4x CPU.**
  - Cards re-key on the pick, so React rebuilds two cards (about 230 nodes) instead of patching them.
  - The pick is priced by the same engine as before. The heat table recomputes only when the picked event or the ticket's leverage changes (`useMemo`), never on a tick.
  - The ease-in is the shared `.swap` (transform and opacity, on the compositor). It runs only after a pick, never on first paint.
- **Steady-state script did not grow.**
  - The deck adds no tick-driven work. Odds are priced at the page's seed mark (scale-free for an isolated position).
  - The price-target note follows the mark at three significant digits, as before.
  - Every new motion is a CSS transition on a value change (heat cells, pills, fills) or a shared primitive. The deck module has no keyframes left: its old shimmer moved to the motion layer's free `[aria-busy]` one.
- **Bytes.** HTML +1.0–1.1 KB gz: the sparklines (at most 30 points, prices rounded to three decimals), the heat table's sixth column when the ticket's leverage is off the standard steps, and the summary. JS +1.9 KB gz and CSS +1.4 KB gz.
- **Server: the deck's reads are cached and bounded.** Probed per call inside `loadDeck` and `getTerminalData`:
  - Warm, the deck's inputs land in 1–11 ms.
  - Cold, the crowd board read (1.4–2.6 s) dominates. It was cold before this change too.
  - The new history reads are `use cache`d per outcome token for 5 minutes across visitors, one per crowd-leading question (two for SOL). They measured 0.17–0.35 s cold. They wait at most 1.2 s (`HISTORY_BUDGET_MS`); past that the deck renders without the 24 h move.
  - The deck streams in its own Suspense boundary when it misses the terminal's 40 ms grace, so the chart, book and ticket never wait on it.
- **The venue scan is read only.** The first cut called `getVenueScan`. That schedules a roughly 2-minute, 170-wallet Phoenix scan after the response whenever the stored scan is stale, so a trade view could spend Phoenix's rate limit on the instance serving the terminal. The deck now calls `storedVenueScan()` (`app/_lib/data.ts`): one store read, 30 s memo, never a scan. The home and event pages keep the scan fresh, as before.
- **LCP and server p50 measured Phoenix, not the deck, in this session.** `getTerminalData`'s candles, book and trades reads took 0.2–2.6 s per request, untouched by this change. So `measure-ui`'s server p50 swung from 23 ms to 4.9 s, and phone LCP from 2.7 s to 4.8 s, on both builds. A clean A from an earlier, quieter run read LCP 912 / 964 ms. The deck's own paint did not move: first paint has no entrance animation, and the cards render in the same flush as before when the inputs are warm.

Screens:
- Desktop: [deck-desktop.jpg](screens/deck-desktop.jpg), against [before/deck-desktop.jpg](screens/before/deck-desktop.jpg).
- A picked event: [deck-desktop-picked.jpg](screens/deck-desktop-picked.jpg).
- Laptop: [deck-laptop.jpg](screens/deck-laptop.jpg).
- A market with no price-target ladder, where the crowd card shows the lead's week: [deck-nvda-desktop.jpg](screens/deck-nvda-desktop.jpg).
- Phone: [deck-phone.jpg](screens/deck-phone.jpg), [deck-phone-crowd.jpg](screens/deck-phone-crowd.jpg), [deck-phone-list.jpg](screens/deck-phone-list.jpg).

Every screen has a before shot under `screens/before/`.

## Backtest dataset: two years of releases, frozen quotes, scored (`pnpm backtest`) — brace-proof-live-tools

**What changed.** `scripts/backtest.mts` replays the live engine (`computeLiqOdds`, unchanged) on every CPI, jobs and Fed release from December 2024 to November 2026 (62 releases) for a ladder of isolated positions, on two price sources scored apart: Binance spot 1-minute klines (BTC, ETH, SOL, all 62 releases) and Phoenix's mark (8 markets, the 32 releases since listing). It commits a model-independent window dataset (`docs/calibration/backtest-windows.csv`), the scored quotes and the scores ([BACKTEST.md](BACKTEST.md)). No app code or page changed.

**Method.** Wall time with `time`, Phoenix and Binance calls and bytes counted in the script's fetch layer, peak RSS from `process.resourceUsage()`. Dec 5 2026, this Mac, load average 14–20 (other workers building), Node 22, one IP shared with the other workers. Phoenix's public API answered 429 (`retry-after: 2`) to most back-to-back calls from this IP all session.

**Fetch: one 15-minute call per market and release, instead of one 1-minute call per window.** Every window starts and ends on a 15-minute edge, so 15-minute mark candles give the same open, low, high and close (checked against Phoenix's 1-minute candles and in the tests). One call covers the quiet window and the release window together; each market's hourly history (the vol input) comes in 1,000-hour calls instead of one 30-day call per window.

| | Before: 1-minute per window | After: 15-minute span per market and release |
|---|---|---|
| Phoenix calls for the 316 Phoenix windows with data (counted from the dataset) | 504 (316 one-minute + 188 thirty-day hourly) + 8 listing | **199** (159 spans + 32 thousand-hour hourly + 8 listing) |
| Cold run, both sources | did not finish: two runs were stopped at 700 and 900 of 1,364 windows after 11 and 12.6 min, stalled in 429 backoff | **14 min 14 s** (fetch 853 s) |
| Requests sent in the cold run | — | Phoenix 268 (191 answered, 77 rate-limited and retried; the 8 listing calls were already cached), Binance 496 (372 one-minute + 124 hourly, no retries) |
| Bytes fetched | — | Phoenix 32.4 MB, Binance 21.5 MB |

Retries now wait out Phoenix's `retry-after` and cap at 30 s instead of doubling to 102 s, and calls are spaced 2.5 s apart, one at a time.

The dataset then gained 7- and 30-day realized vol for BTC and SOL too (they quote at config vol, but a live-vol model needs their history): 20 more Phoenix calls (10 thousand-hour chunks each) and 248 Binance calls, fetched in a second, incremental run in 2 min 5 s (45 Phoenix requests, 25 of them rate-limited). A cold run from scratch now needs 219 Phoenix calls and 744 Binance calls.

**Reuse: a model change is rescored offline in seconds.** Before, the only record was the scored output, so testing a model change meant refetching Phoenix (above). Now `pnpm backtest --windows` re-quotes the committed windows with the current model:

| Mode | Network | Wall | Score (11,392 quotes + 2,000-rep bootstrap) | Peak RSS |
|---|---|---|---|---|
| `pnpm backtest` (cold) | 764 requests | 14 min 14 s | 0.24 s* | 119 MB |
| `pnpm backtest --offline` (disk cache) | none | 2.3–4.3 s | 1.5–3.4 s | 129–142 MB |
| `pnpm backtest --windows` (committed CSV, no cache) | none | **1.6–4.7 s** | 1.3–4.1 s | **85–91 MB** |

Ranges are repeat runs as the load average moved between 13 and 20. \* In the cold run the quoting happened inside the fetch phase; the later modes count it in scoring. All three produce identical scores and a byte-identical `backtest-quotes.csv`.

**Committed size.** `backtest-windows.csv` 164 KB (1,364 rows), `backtest-quotes.csv` 889 KB (11,392 rows), `backtest.json` 36 KB, `backtest-excluded.txt` 39 KB. `lib/backtest/dataset.ts` imports `backtest.json` (36 KB), but no page imports the reader, so nothing reaches a bundle.

## Motion layer (every page) — brace-motion

The shared motion primitives are `app/motion.css`, `app/template.tsx` (route transitions), `<Ticker>` (odometer digits) and the rolling `<Countdown>` digits. [DESIGN-FRAMER.md](DESIGN-FRAMER.md#shared-motion-primitives) lists them, and they are applied to the landing, `/app`, `/markets`, `/events` and the bars across the product. What the layer is built to cost:
- **No first-paint cost.** Route transitions run only on client navigations. Odometers above the fold roll in CSS on first paint, and the real digit holds the text, so the LCP text is never held at opacity 0. Below-fold figures roll when scrolled to.
- **No per-tick work beyond a text change.** A countdown remounts only the digits that changed. A live re-read rolls a figure by changing one custom property per digit, and the transform transition runs on the compositor.
- **Scroll reveals** use `view()` timelines, with no observer and no JS. They release their transform once in (`backwards` fill), so card hovers still apply.
- **JS.** One client component, `Ticker`, about 0.6 KB gz with one shared IntersectionObserver. Everything else is CSS. `motion.css` adds 1.3 KB gz of CSS to every route.

### Route budget, interleaved A/B (`scripts/measure-ui.mjs`, phone profile)

Two production builds served side by side, measured alternately route by route, so both saw the same machine load (load average 9–41 during the runs):
- **base:** current main with the three motion commits reverse-applied.
- **motion:** current main.

Each LCP cell is the median of three cold loads; the two figures are the two rounds.

| Route | Client JS gz | CSS gz | LCP base | LCP motion | LCP element |
|---|---|---|---|---|---|
| `/` | 175.5 → 177.2 KB | 53.5 → 54.9 KB | 1028, 1028 ms | 1072, 1052 ms | hero copy |
| `/app` | 189.1 → 190.2 KB | 43.5 → 44.8 KB | 1032, 1016 ms | 1096, 1076 ms | hero card |
| `/predictions` | 166.3 → 166.9 KB | 43.5 → 44.8 KB | 860, 856 ms | 900, 868 ms | |
| `/events` | 168.0 → 168.6 KB | 43.5 → 44.8 KB | 836, 820 ms | 832, 820 ms | |
| `/markets` | 167.3 → 168.0 KB | 44.6 → 45.9 KB | 940, 908 ms | 1012, 996 ms | page-head paragraph (both builds) |
| `/trade/SOL` | 265.0 → 265.6 KB | 47.0 → 48.3 KB | 860, 856 ms | 2588*, 856 ms | |

\* Server time was 212 ms in that run, and Phoenix was rate-limiting the terminal's reads (429). The second round matched the base exactly.

**Reading it.**
- **Bytes.** +0.6 KB JS on every route, from the `Ticker` chunk and the countdown's digit spans. +1.1 to 1.7 KB on `/` and `/app`, which render odometers in server components. +1.3 KB CSS everywhere.
- **LCP.** Within the ±100 ms band that earlier sections measured between identical builds on this machine. On `/app` (+60 ms) and `/markets` (+70–90 ms), though, both rounds leaned the same way, so read it as a possible small cost rather than none:
  - `/markets`: the LCP element is the page-head paragraph in both builds, and the motion layer does not touch it.
  - `/app`: the hero card's odometer digits paint from the first frame.
  - A single traced load per build afterwards put the motion build ahead on both routes: `/markets` 848 against 968 ms, `/app` 940 against 1132 ms.
- **Server time** swung from 15 ms to 4.8 s across runs, on both builds, under parallel lanes' load. The motion layer adds no server work beyond the digit spans' markup: HTML gz is +0.1 to 1.7 KB.

### After load (`scripts/measure-motion.mjs`, desktop 1440 and a 4x-throttled phone)

Run on each build at the time:
- **Before:** baseline `6193d21`.
- **After:** the motion build. Its "running animations" column counts time-based / scroll-linked separately; the baseline column was one total.

| Route | Profile | CLS before → after | INP before → after | Long frames in scroll | Running animations before → after |
|---|---|---|---|---|---|
| `/` | desktop | 0.000 → 0.000 | 48 → 40 ms | 5 → 0 | 66 → 10 / 78 |
| `/` | phone | 0.000 → 0.000 | 48 → 48 ms | 0 → 0 | 66 → 10 / 78 |
| `/app` | desktop | 0.000 → 0.000 | 32 → 48 ms | 0 → 0 | 4 → 4 / 12 |
| `/app` | phone | 0.000 → 0.000 | 16 → 48 ms | 0 → 0 | 3 → 3 / 6 |
| `/events` | desktop | 0.001 → 0.001 | 56 → 72 ms | 0 → 0 | 2 → 19 / 0 |
| `/events` | phone | 0.000 → 0.000 | 48 → 56 ms | 0 → 0 | 1 → 1 / 0 |
| `/markets` | desktop | 0.001 → 0.001 | — | 0 → 0 | 1 → 1 / 0 |
| `/markets` | phone | 0.000 → 0.000 | — | 1 → 1 | 0 → 0 / 0 |
| `/trade/SOL` | desktop | 0.004 → 0.002 | 48 → 32 ms | 0 → 0 | 1 → 3 / 0 |
| `/trade/SOL` | phone | 0.000 → 0.000 | 0 → 0 ms | 0 → 0 | 0 → 0 / 0 |

**Reading it.**
- **Scrolling stays smooth.** No route drops frames while the page scrolls: long animation frames are 0 everywhere except one on the `/markets` phone, the same as the baseline.
- **INP stays at 16–72 ms**, well under the 200 ms "good" line. The clicks are disclosure rows and tabs, which now animate open. Those animations run on the compositor after the click's paint, so they add little to INP. The run-to-run swing is about ±16 ms.
- **The extra running animations are scroll-linked.** The landing's 78 are `view()` timelines (staggered cards, fills), which do no work unless the page scrolls. The time-based count settles back to the page's own live dots and ticker.
  - The 19 on `/events` desktop are countdown digits caught mid drop-in at the moment of counting. Each one lasts 360 ms.
- **Fixed while measuring: a 0.12 CLS jump on `/markets`.** "Events moving these markets" streams into a 196 px box but lands at 594 px (665 on phones). When it arrived after first paint, the stats strip and table jumped 400 px. This was already the case before the motion layer; the earlier baseline happened to stream the band in the first flush. The band now streams into a skeleton of its own height (`EventBandSkeleton`), with the shared shimmer. CLS is 0.001, the median of three runs.

Screens, a fixed time into each animation (`node scripts/motion-frames.mjs`):

| | Desktop | Phone |
|---|---|---|
| Hero figures rolling on first paint | [hero odometer](screens/motion-hero-odometer-desktop.jpg) | [phone](screens/motion-hero-odometer-phone.jpg) |
| A card grid revealing as it scrolls in | [landing stagger](screens/motion-landing-stagger-desktop.jpg) | [phone](screens/motion-landing-stagger-phone.jpg) |
| The markets strip mid-roll | [markets odometer](screens/motion-markets-odometer-desktop.jpg) | [phone](screens/motion-markets-odometer-phone.jpg) |
| A route change: the new page rising in, its list on the shimmer skeleton | [route change](screens/motion-route-change-desktop.jpg) | [phone](screens/motion-route-change-phone.jpg) |

## Judging week: Timeout restores, alert rules, Jupiter Perps, the embed and the Blink — brace-judge-next

Measured on Dec 5 against a local production build (`pnpm build && pnpm start -p 3419`), on the shared Mac at load average 4–5. Wallets are live mainnet: `J7cQ…NbrH` (13 Phoenix positions) and `CHq7…SnVv` (2 Jupiter Perps positions).

### The minute job (`/api/cron/minute`: alerts, restore links, receipts heartbeat)

Built to cost nothing when nothing is due:
- Due slots come from static event data.
- The store is read only when an alert lead or a restore slot is due.
- The receipts heartbeat is checked only inside a snapshot span.

| | Before (no restore or heartbeat checks) | After |
|---|---|---|
| Idle tick, store reads / writes / lists | 0 / 0 / 0 (alerts only) | 0 / 0 / 0 (alerts, restores, heartbeat) |
| Idle tick, wall time (3 runs) | — | 5.5, 2.3, 1.4 ms |
| Provider calls when idle | 0 | 0 |

### Jupiter Perps priced by the engine (`lib/venues/odds.ts`)

| | Cost |
|---|---|
| `priceBook`, 2 positions (window, quiet, and the 8,000-path hold) | 1.3 ms |
| Upstream reads | 1 Jupiter read per wallet. The `HttpClient` caches it 15 s, and a 404 is remembered 60 s. |

On the wallet page, the card sits in its own `<Suspense>` under the Phoenix cards. It never holds the shell or the LCP, and renders nothing for a wallet with no Jupiter positions. `/api/v1/positions` adds about 0.65 ms per non-Phoenix position for its new `odds` field.

### Embed and Blink (`/embed/[address]`, `/api/actions/odds`)

The baseline is the wallet page, which was the only way to show a wallet's odds before this.

| Surface | Payload | Warm TTFB | Cold |
|---|---|---|---|
| `/w/<wallet>`, the page (baseline) | 118 KB HTML, plus the app's JS | 10 ms | 2.1 s to full HTML |
| `/embed/<wallet>` | **3.4 KB** HTML; no JS, fonts or images | 8–9 ms | 240 ms |
| Blink GET card (`?wallet=`) | 1.0 KB JSON | 7–8 ms | (same reads as the embed) |
| Blink intro card | 0.5 KB JSON | 2 ms | — |
| Blink icon (PNG, 640²) | 40 KB | 22 ms | — |
| Blink `reduce`: fresh account read, build and simulate the order | 1.3 KB JSON | 0.36–0.58 s (90–175 ms when it read the 15 s cache) | 1–4 s (account, blockhash, priority fees, Phoenix snapshot, simulate) |

What sets the server time:
- The wallet lines: `phoenixLines` costs 1.4 ms per position (the hold, plus the hold after the suggested cut), so 35 ms for a 12-position book.
- The CDN caches the embed and the card for 15 s, so that work runs at most once per wallet per 15 s.
- `reduce` reads the signer's account fresh (`noResolve`, no cache), because a card can be minutes old and the cut is sized from the live position. That one Phoenix call is the 0.3–0.4 s it added; a stale copy (Phoenix throttling) is refused with a 503, never sized from.


## World odds, Hedge/Floor, Solana commitments, judging-week watchdog — brace-judge-world

### Routes (`scripts/measure-ui.mjs`, phone profile, same session, no World key)

A is `9b44533` (before World), B is `c19fca4` (World UI as first shipped), C is this change (World stylesheet removed). Each row is the median of three loads; two runs per build. The load average was 4–6 throughout.

| Route | | HTML gz | Server p50 | Client JS | CSS | Stylesheets | LCP (two runs) |
|---|---|---|---|---|---|---|---|
| `/e/fed-2026-12-09` | A | 30.4–33.5 KB | 19–31 ms | 183.2 KB | 54.0 KB | 7 | 908, 868 ms |
| | B | 31.1 KB | 16 ms | 183.2 KB | 55.1 KB | 8 | 1000, 1000 ms |
| | C | 29.7–33.1 KB | 15–18 ms | 180.0 KB | 56.2 KB | 7 | 860, 888 ms |
| `/predictions` | A | 53.7–60.9 KB | 26–31 ms | 179.1 KB | 50.0 KB | 6 | 992, 840 ms |
| | B | 54.2 KB | 25–28 ms | 179.1 KB | 51.1 KB | 7 | 1164, 1160 ms |
| | C | 52.8–60.2 KB | 30–37 ms | 179.1 KB | 53.5 KB | 6 | 1016, 852 ms |

C includes the other lanes' commits made since A, which is why its CSS bytes differ.

The LCP element is the same in every build: the "What this means" paragraph on `/e` and the lead paragraph on `/predictions`. B's regression came from first paint, not from World's content. `world.module.css` was one more render-blocking stylesheet on a 150 ms RTT phone link, and it cost 100–300 ms. In C:
- The odds card takes the event page's own crowd-list classes.
- The strip and the portfolio list use globals and inline layout.

Both routes load the stylesheets they had before World, and LCP is back in A's range.

The World section itself never holds the shell:
- It streams inside `<Suspense>`, racing World's API against 2.5 s.
- With a key, the shared `HttpClient` caches the event read (TTL plus stale-while-revalidate) and coalesces concurrent page loads into one read.
- Without a key it renders the "World quotes unavailable" state without a network call.

### Fix my odds, option (c), on `/trade/[market]`

| | Cost |
|---|---|
| JS on page load | 0 B. None of the 20 JS files `/trade/SOL` loads contains the World fix (checked in the browser). |
| JS when Fix my odds opens | one chunk, 6.5 KB gz (16.8 KB raw), via `next/dynamic` |
| Network while the panel is closed | none. The 5 s re-quote runs only while it is open and the tab is visible. |

### Hot paths (`pnpm bench`, `lib/world/world.bench.ts`, `lib/receipts/commit.bench.ts`)

| Case | p50 | p99 |
|---|---|---|
| `parseEvent` (World Fed event) | 0.0019 ms | — |
| `defaultBracket` + `bracketOptions` + `sizeCover` | 0.0001 ms | — |
| `worldCover`, cold client | 0.0485 ms | 0.26 ms |
| `worldCover`, warm client (cached event and book) | 0.0099 ms (4.9× faster than cold) | — |
| `worldCover`, no key (refusal) | 0.0012 ms | — |
| `canonicalJson`, 720 positions (250 KB) | 1.56 ms | 2.7 ms |
| `sha256Hex`, 250 KB (WebCrypto) | 0.12 ms | — |
| `buildCommitTx` (memo, sign) | 0.14 ms | — |

A Solana commitment adds under 2 ms of CPU to a snapshot tick, plus the RPC round trips:
- a blockhash;
- one send, rebroadcast every 3 s until confirmed;
- one `getBlockTime`.

The per-event lease adds one write, a 1.5 s wait and two reads, only when a send is due.

Not 10×: nothing in this lane had a 10× to win. The page cost was the extra stylesheet, now gone. The World read was already cached by the shared client.

## Judging week, core: model v2.1, Fix my odds, the homepage split, usage counters — brace-judge-core

### Homepage: six sections, the rest on `/how-it-works`, `/proof`, `/about`

Before is the homepage at `d2ac541^`, with its header and stylesheet, built and served on the same machine in the same session as after (`806996e`). Both were measured on `next start`, warm, with Chrome on localhost, three loads per row. The curl figures are medians of five requests.

| `/` | Before | After | |
|---|---|---|---|
| HTML, raw | 582,079 B | 206,692 B | 2.8× smaller |
| HTML, gzip | 86.8 KB | 38.6 KB | 2.2× smaller |
| DOM elements | 2,866 | 1,066 | 2.7× fewer |
| Page height, 1440×900 | 23,786 px | 9,273 px | |
| Page height, 390×844 | 36,695 px | 13,326 px | |
| Server, full response (curl p50) | 27.4 ms | 18.5 ms | |
| LCP, 1440 / 390 (local, p50) | 44 / 48 ms | 40 / 44 ms | same element, the hero |
| Client JS / CSS | 173 / 51 KB | 173 / 51 KB | unchanged |

The moved sections cost nothing until someone opens their page:

| Page | HTML raw | DOM elements |
|---|---|---|
| `/how-it-works` | 234 KB | 1,430 |
| `/proof` | 229 KB | 866 |
| `/about` | 114 KB | 434 |

The live parts stream as before: the slider and how it works share one `getLanding` read, the latest receipt and the Why Solana proofs share one per-request `cache`, and the This week strip streams in its own `<Suspense>`.

### Usage counters (`lib/stats/usage.ts`, `/stats`)

| Case | Cost |
|---|---|
| `usageHash` (HMAC-SHA256, 16 hex) | 0.9 µs |
| `noteWalletView` (hash, count, schedule) | 1.3 µs, in the request |
| Store writes | one per instance at most every 10 s, plus one per signature, all after the response (`after`) |
| `usageWeek`: 7 days × 20 instances, 2,000 wallets each (140 shards, 38 KB each) | 31 ms CPU (memory store), then memoised 60 s |
| `usageWeek` on Blob | 7 `list` calls and one `get` per shard, in parallel, at most once a minute per instance |
| `/stats`, local fs, warm | 1.5–10 ms |

Measured with a one-off `tsx` script against the module (not committed). The odds rows below were measured the same way.

### Odds hot paths (model v2.1, same machine, load 2.7–4.1)

| Case | p50 |
|---|---|
| `eventTouch`, Gaussian (v1's shape) | 0.11 ms |
| `eventTouch`, Student-t(4) mixture (v2) | 0.23 ms (2.1× v1, 14 Gaussian touches per call) |
| `quietTouch` | 0.0012 ms |
| `holdForDistance`, 20,000 paths, two releases in the hold | 0.45 ms (draws cached; common random numbers) |
| `leverageForHold` (Fix my odds solve: bisection on the hold) | 13.7 ms, on click, never per render |

Live vol stays off the request path:
- 2 Phoenix calls, about 2.3 MB, 1.5–3.4 s cold.
- The result is cached for 30 minutes.
- A request waits at most 4 s, then quotes on config vol, labelled.

### Smaller items

- **Neutralize page (`/w/[address]/n/[pos]`).**
  - Before: every request logged a blocking-prerender error with a 20-line stack, because Phoenix's account cache read `Date.now()` while racing `requestNow()`.
  - After: none, measured across four requests. `requestNow()` resolves at request time, so reading it first adds no measurable latency.
- **Sample wallets on `/portfolio`.**
  - The chips read the stored venue scan: zero Phoenix calls per page load.
  - The scan itself reads 106 wallets in about 95 s, after the response.
  - A sample `/w/` page renders in 0.9–1.8 s, bound by Phoenix.
- **A far release on the chart.**
  - Before: on 1m, 5m and 15m the edge chip did nothing. lightweight-charts will not scroll past the last real bar.
  - After: it switches to the first timeframe whose 280-bar fit reaches the release. That costs one candle fetch on a path the timeframe buttons already use, and adds no whitespace points.

## Landing motion and the wallet marks (Dec 8 2026) — brace-agent-native

The landing gained a hero entrance (`.enter` steps), reveals that play once (`<RevealOnce>`, replacing scroll-scrubbed reveals that slid back out on the way up), a sheen on the primary buttons, odometer tick-ins for the hero's two odds and the Solflare and Phantom marks in the "Trade on" strip. Measured on two production builds served side by side on one machine (base: `main` at `a9c87dd`; change: the same plus this work), alternated, on Dec 8 2026 at about 10:25 UTC, with a load average of about 16.

**LCP, CLS** (`scripts/measure-10x.mjs`, `RUNS=5`, two rounds):

| `/` | LCP base | LCP change | CLS | LCP element |
|---|---|---|---|---|
| desktop 1440×900 | 200, 176 ms | 160, 172 ms | 0.000 both | hero paragraph (base), hero headline block (change) |
| phone, throttled | 1000, 1064 ms | 1052, 1028 ms | 0.000 both | |

A first version also rose the headline and the paragraph (transform only, no fade). It took desktop LCP to 1088 and 1140 ms. Chrome reported the headline's paint only when its animation ended. With the two left still and the sequence playing around them, LCP is back at the base, so both stay still.

**After load** (`scripts/measure-motion.mjs`, desktop and a 390×844 phone at 4× CPU, a slow scroll down and back):

| | base | change |
|---|---|---|
| CLS | 0.000, 0.000 | 0.000, 0.000 |
| INP (3 clicks) | 40, 48 ms | 40, 56 ms |
| Long frames in scroll | 0, 0 | 0, 0 |
| Slow rAF frames | 0.0%, 0.0% | 0.0%, 0.0% |
| Running animations, time / scroll-linked | 9 / 83 | 9 / 0 |

**Bytes.** `<RevealOnce>` lands in the chunk that already holds `<Ticker>`: 8,096 → 9,364 bytes, 3.4 → 3.8 KB gz. The landing's CSS goes from 30.0 to 30.4 KB gz. The two marks are 947 and 960 bytes, cached files at 18 px like the rest of the strip.

With reduced motion, nothing is held back and no animation runs after load. The 32 bars on the page each grow once, with the section that holds them.

**A line that dropped the hero on phones.** Once live, the throttled phone run showed CLS 0.001: the logo rows moved down 24 px at about 0.6 s (1.2 s on brace-beta). The cause was older than this work. The hero's live sentence ("Next: Fed decision in … on a quiet afternoon.") streams in after first paint, and its fallback held two lines. From 320 to 414 px wide the sentence takes three, so the buttons and logos dropped a line when it landed. Before, the logos were still fading in at that moment, which kept the shift out of CLS. The fallback now holds three lines below 460 px. On the same build after the fix, three loads each at 320, 360, 390, 430 and 1440 px report no layout shift.

## The one-page landing restored — brace-landing-restore

The captain preferred the landing as it was before the split (`d2ac541`), so the homepage again renders every section (plus Fix my odds, alerts and Brace AI under Inside the app, and the backtest leading the proof grid). Before is `d6841ce` (the six-section homepage), after is this branch. Both were built and served with `next start` on the same machine within minutes of each other, warm, with Chrome on localhost. LCP is the median of three loads, and the curl figures are the median of five.

| `/` | Six sections (`d6841ce`) | Restored | |
|---|---|---|---|
| HTML, raw | 207,077 B | 593,349 B | 2.9× larger, back to the pre-split 582 KB |
| HTML, gzip | 36.2 KB | 85.4 KB | |
| DOM elements | 1,061 | 2,966 | |
| Page height, 1440 / 390 | 9,273 / 13,388 px | 25,250 / 38,810 px | |
| Server, full response (p50) | 23.5 ms | 36.9 ms | +13 ms, streamed after the hero |
| LCP, 1440 / 390 (p50) | 100 / 96 ms | 96 / 100 ms | same element (the hero subhead), within noise |
| JS / CSS on the wire | 558 / 228 KB | 558 / 229 KB | unchanged: the sections are server components |

The extra bytes are below the fold and stream in after the hero's shell, so first paint and LCP do not move. The live sections still share one `getLanding` read per request, and Venue still reads the stored scan.

The hero overlap was a cascade bug, not a layout one. The global `.page { margin: 0 auto }` loads after `landing.module.css` in production, so `.dashWrap`'s 104 px top margin computed to 0. The dashboard sat flush against the logo rows, with its glow line through them. The footer's `padding-block` was lost the same way. Both rules now use two classes. The gap between the logo rows and the dashboard measures 104 px at 1440 and 1280 and 72 px at 390, and `e2e/smoke.spec.ts` asserts at least 48 px.

## World as the venue: Up/Down rounds, the price relay, Jupiter odds data — brace-world-jupiter

### The price relay (`pnpm bench`, `lib/world/world.bench.ts`)

World's `world_prices` websocket repeats an unchanged quote every Solana slot (about 400 ms). The bench replays 60 s of the real feed for the three open SOL rounds (813 frames, recorded 2026-12-08, `lib/world/__fixtures__/ws-sol-60s.json`). It compares a naive relay (one upstream socket per browser, every frame forwarded) with the shipped hub (`lib/world/stream.ts`: one socket per server instance, ref-counted subscriptions, a frame forwarded only when a price moved).

| viewers | design | upstream sockets | SSE frames / 60 s | SSE KB / 60 s | KB per viewer-minute |
|---|---|---|---|---|---|
| 1 | naive: a socket per browser, every frame | 1 | 813 | 116 | 116.4 |
| 1 | shipped: one hub, changes only | 1 | 207 | 29 | 29.3 |
| 50 | naive | 50 | 40,650 | 5,819 | 116.4 |
| 50 | shipped | 1 | 10,350 | 1,466 | 29.3 |

So 75% fewer frames and bytes per viewer, and World sees one socket per instance however many browsers watch. CPU is small either way: replaying the whole minute through the hub costs 0.55 ms for one viewer and 4.5 ms for fifty (p50); `parseTick` is 0.5 µs a frame. The browser also closes its stream while the tab is hidden.

### Jupiter as the first odds source

| Read (live, same minute) | Bytes | Time (3 reads) |
|---|---|---|
| Jupiter `/events/POLY-770450?includeMarkets=true` (Fed) | 11.9 KB | 0.49, 0.27, 0.28 s |
| Polymarket Gamma `/events?series_id=35…&limit=1` (Fed) | 28.0 KB | 0.49, 0.45, 0.42 s |
| Jupiter `/events/search` (cached 5 min) | 5.5 KB | 0.30 s |

Jupiter's event is 57% smaller than Gamma's for the same book, and when Jupiter answers, the board drops Polymarket's copy, so the event page reads one book instead of two. Parsing is not a cost: `parseHits` + `pickHit` 0.8 µs, `toGammaEvent` 1.9 µs (p50).

### Routes (`scripts/measure-ui.mjs`, phone profile, same session, `BRACE_DEV_COUNTRY=IN`, World key set)

A is `3a37bf5` (before this work). B is `5ebc381`: rounds cards on the landing, trade, event and Predictions pages, with the ticket bundled into the card. C is this change: the ticket (quote, order and wallet code) moved to `WorldRoundTicket.tsx` and loaded with `next/dynamic` on the first pick, preloaded when the pointer reaches Up or Down. Each cell is two runs; the load average was 2.3–4.7.

| Route | | HTML gz | Server p50 | Client JS | CSS | LCP (two runs) |
|---|---|---|---|---|---|---|
| `/` | A | 88.1–89.5 KB | 31–32 ms | 178.6 KB | 59.0 KB | 976, 956 ms |
| | B | 93.2–93.6 KB | 34 ms | 188.3 KB | 61.2 KB | 964, 976 ms |
| | C | 93.2–93.5 KB | 33–40 ms | 182.3 KB | 59.8 KB | 976, 964 ms |
| `/trade/SOL` | A | 36.3–36.5 KB | 19–20 ms | 277.9 KB | 69.2 KB | 1092, 1048 ms |
| | B | 38.4–38.8 KB | 20–24 ms | 297.3 KB | 70.7 KB | 1068, 1048 ms |
| | C | 38.8 KB | 20–36 ms | 284.2 KB | 70.0 KB | 1084, 1076 ms |
| `/e/fed-2026-12-09` | A | 30.5–30.6 KB | 14 ms | 172.2 KB | 67.8 KB | 972, 984 ms |
| | B | 32.8–33.2 KB | 15–30 ms | 191.0 KB | 69.3 KB | 1036, 1052 ms |
| | C | 32.4–33.6 KB | 15–19 ms | 178.3 KB | 68.7 KB | 1044, 972 ms |
| `/predictions` | A | 54.8 KB | 23–27 ms | 171.3 KB | 63.2 KB | 1156, 1156 ms |
| | B | 56.8–57.3 KB | 26 ms | 181.6 KB | 65.4 KB | 1220, 1220 ms |
| | C | 56.6–56.9 KB | 27 ms | 174.9 KB | 64.1 KB | 1156, 1164 ms |

- Splitting out the ticket took 6–19 KB of client JS off every route with a rounds card. What remains over A (3.6–6.4 KB) is the card itself and its `EventSource`.
- LCP is back to A's on `/predictions` and within run-to-run noise on `/` and `/trade/SOL`.
- The rounds card renders on the server from a 4 s cached read and waits at most 1.2 s for World before handing off to the browser, so World cannot hold a page. It is in its own `Suspense`, after `requestNow()`, so no page is prerendered with a stale round.
- One C run of `/trade/SOL` read 5–9 s on the server; the reruns read 20–36 ms. That is the Phoenix-bound swing noted under the trade deck, not the card: World's read is capped at 1.2 s.
- The trade page uses the compact card (each round's odds beside its details, 155 px instead of 250 px), so the Phoenix chart, book and ticket stay above the fold at 1440×1000.

## 10x: no visitor waits on an upstream; shared caches across instances — brace-frontend-10x

**What was slow.** Every page renders its data after `requestNow()` (cacheComponents), inside Suspense holes behind a cached static shell. The shell arrived in 50–120 ms, but the holes waited on upstreams whenever a cache had lapsed:
- Next's built-in in-memory `use cache` handler drops an entry at `revalidate`, so the first visitor after each 15–60 s window waited on Phoenix, the crowd sources and the calendar.
- Phoenix stats (15 s TTL) and the blob store (30 s TTL) behaved the same in our own memos.
- On Vercel, Fluid spreads traffic over several instances, and each cold one fetched and priced everything itself: 245 KB of markets, stats, and event risk for ~115 markets.

**What changed.**
- `lib/cache/swr-handler.cjs` is the `use cache` handler: Next's own LRU, kept until `expire`. It reports each entry's real `revalidate`, so Next serves the stale entry and refreshes it in the background. Tags invalidate as before.
- Upstream reads shared by every instance use `use cache: remote`, which is Vercel's runtime cache: crowd odds and history, the calendar, sparklines, vol and event odds. The markets view (board, stats, event risk) is one shared entry per region, rebuilt every 15 s.
- `memo`/`memoByKey` take `swrMs`. Phoenix stats are served up to 2 min stale and markets up to 30 min, while one reload runs. Blob reads serve the last value for 10 min past their TTL.
- The terminal's first paint takes candles, book and tape within 150 ms, or else that market's last snapshot (at most 2 min / 1 min old). The browser goes live on Phoenix's WebSocket right after.

**Measured.** The script is `node scripts/measure-10x.mjs <base> [routes]`: TTFB, LCP, CLS, load and bytes, 3 runs each (medians), desktop 1440 and a phone at 1.6 Mbps with 4x CPU throttle. Full document stream times come from `curl`.

Baseline, live deploy, Dec 7 23:41 UTC, before any change:

| Route | Device | TTFB | LCP | CLS | Load | JS |
|---|---|---|---|---|---|---|
| `/` | desktop / phone | 52 ms | 304 / 1516 ms | 0.000 / 0.001 | 4969 / 4973 ms | 189 KB |
| `/app` | desktop / phone | 53 ms | 248 / 1608 ms | 0.001 / 0.001 | 4572 / 4478 ms | 210 KB |
| `/events` | desktop / phone | 120 ms | 296 / 1396 ms | 0.001 / 0.000 | 846 / 2058 ms | 183 KB |
| `/e/fed-2026-12-09` | desktop / phone | 78 ms | 788 / 1452 ms | 0.001 / 0.000 | 991 / 3389 ms | 182 KB |
| `/trade/SOL` | desktop / phone | 45 ms | 1212 / 1588 ms | **0.048** / 0.002 | 986 / 2416 ms | 317 KB |
| `/predictions` | desktop / phone | 58 ms | 312 / 1524 ms | 0.001 / **0.051** | 1134 / 2241 ms | 209 KB |

On `/` and `/app`, "Load" is the document stream staying open while the holes waited (`/app`: 3.4–6.0 s over five live fetches). The two CLS spikes were content landing late: the trade chart panel moved at 1.2 s, and the Predictions featured card at 2.0 s.

Full document stream, local `next start`, warm, then after a 70 s lull (every cache window lapsed):

| Route | Before: warm / after lull | After: warm / after lull |
|---|---|---|
| `/app` | 25 ms / 3,440 ms | 26 ms / **39 ms** |
| `/` | 33 ms / 3,320 ms | 30 ms / **30 ms** |
| `/trade/SOL` | 21 ms / 640 ms | 21 ms / **410 ms** |
| `/markets` | 14 ms / — | 20 ms / **27 ms** |

Locally, after the change, CLS is 0.000–0.003 on `/app`, `/trade/SOL`, `/predictions` and `/e/fed-…`, on desktop and phone. Data no longer lands seconds after the shell.

After, live deploy, Dec 8 06:36 UTC (`52cd40f`), same script and settings:

| Route | Device | TTFB | LCP | CLS | Load (before → after) |
|---|---|---|---|---|---|
| `/` | desktop / phone | 70 ms | 244 / 1564 ms | 0.000 / 0.001 | 4969 → **846** / 4973 → **2340** ms |
| `/app` | desktop / phone | 70 ms | 236 / 1548 ms | 0.001 / 0.000 | 4572 → **790** / 4478 → **2496** ms |
| `/events` | desktop / phone | 47 ms | 248 / 1428 ms | 0.001 / 0.000 | 846 → 747 / 2058 → 2104 ms |
| `/e/fed-2026-12-09` | desktop / phone | 53 ms | 916 / 1508 ms | 0.001 / 0.000 | 991 → 809 / 3389 → **2151** ms |
| `/trade/SOL` | desktop / phone | 51 ms | 740 / 1920 ms | **0.048 → 0.001** / 0.001 | 986 → 856 / 2416 → 2420 ms |
| `/predictions` | desktop / phone | 47 ms | 236 / 1608 ms | 0.001 / **0.051 → 0.000** | 1134 → 779 / 2241 → 2296 ms |

The document stream for `/app` went from 3.4–6.0 s to 0.68–0.81 s live (`/` 1.0–1.1 s, `/trade/SOL` 0.75–0.87 s), and a page that waited 3–6 s after a lull now answers from the stale entry while it refreshes. Phone LCP stays at ~1.4–1.9 s: it is the throttled network fetching ~190 KB of framework JS, not server time. There is no `/odds` route (it 404s); `/markets` is the odds board, at 48 ms TTFB and 0.000 CLS.

Layout, live, every route at 1440, 1024 and 390 (`node scripts/audit-10x.mjs`): no horizontal overflow and no shift over 0.01 within 5 s of load on `/`, `/app`, `/events`, `/e/fed-…`, `/trade/SOL`, `/predictions` and `/board`. The fixes on the way:
- `/board`: the heat table's fallback is its own height (CLS 0.036–0.047 at 1440 and 1024).
- `/predictions` and `/trade`: World's streamed cards hold their height while they stream (0.12 and 0.029), and the rounds card's status keeps its width, so "Connecting…" turning "Live" no longer re-wraps it on phones (0.028).
- `/app`: the hero carousel scrolls sideways only; it used to scroll ~100 px vertically under a trackpad and show empty space.

**Under load.** Every Phoenix call in a process shares one token bucket (1.5/s, burst 6). On a fresh server, a visitor's own trader-state read queued behind every page's cache fills (markets, stats, candles) for 30 s and more; the mobile Neutralize e2e failed 3 runs in 4 at 8 workers. The limiter now serves a trader's own read first (224/224 under the same load). A trade terminal's first read of a market gets 3 s, then paints without it while the browser fills in the candles, book and tape.

**JS.** 180–310 KB gzip per route, of which ~120 KB is React DOM and the Next router (224 + 158 KB raw). Brace's own client code is the remainder, and the AI panel and charts are already split out. Nothing large was left to cut.

## Design review (app/, Dec 8 2026) — brace-design-review

**How measured.** `node scripts/measure-10x.mjs`: 3 runs per route, medians; desktop 1440 unthrottled, and a phone at about 1.6 Mbps with a 4× CPU throttle. Both builds ran under `next start` on the same laptop within half an hour of each other. Before is `cd5c290`, the last commit ahead of this pass; after is the design-review head. LCP and CLS are local, so read them against each other, not against the live tables above.

| Route | Device | LCP before → after | CLS before → after | JS before → after |
|---|---|---|---|---|
| `/` | desktop / phone | 112 → 176 / 972 → 1060 ms | 0.000 → 0.000 / 0.000 → 0.000 | 182 → 182 KB |
| `/app` | desktop / phone | 124 → 156 / 1164 → 1304 ms | 0.000 → 0.001 / 0.000 → 0.000 | 210 → 211 KB |
| `/e/fed-2026-12-09` | desktop / phone | 96 → 100 / 1088 → 1144 ms | 0.000 → 0.000 / 0.000 → 0.000 | 210 → 211 KB |
| `/trade/SOL` | desktop / phone | 416 → 420 / 1072 → 1096 ms | 0.001 → 0.000 / 0.000 → 0.000 | 308 → 309 KB |
| `/predictions` | desktop / phone | 164 → 96 / 1284 → 1380 ms | 0.001 → 0.000 / 0.000 → 0.000 | 209 → 210 KB |

TTFB was 3–8 ms on both builds. The after run had slightly higher TTFB from machine load, so the LCP changes of 30–100 ms are the spread of three runs, not a cost of the change. JS grew by at most 1 KB.

**A regression caught and dropped.** Enlarging the event hero's countdown to 40 px made it the page's largest paint. Its digits re-render at hydration, so event-page LCP moved from 96 to 356 ms. The countdown is back at 32 px and LCP is 100 ms.

**Shift.** In the worst baseline run, the trade terminal's World card moved the page by 0.093 at 0.65 s: its fixed-height loading box (157 px) did not match the card. The new skeleton is the card's own markup and takes the same height at every width. CLS is 0.000 on `/trade/SOL` in the after runs.

## Market picker: whole pills, a phone sheet, a list that takes the scroll (Dec 9 2026) — brace-market-picker

**How measured.** `RUNS=5 node scripts/measure-picker.mjs <base>`, medians. Desktop is 1440x900 unthrottled; phone is 390x844 with touch and a 4× CPU throttle. Before is the live `bracemarkets.com` (main at `73e7d5e9`); after is this change under `next start` on the same laptop a few minutes later (load average ~4). The open and filter times include network and machine noise of ±20 ms between runs.

| Device | Class pills drawn | Wheel or swipe over the list | Open (click → 20 rows) | One keystroke filter | p95 frame while scrolling |
|---|---|---|---|---|---|
| desktop before → after | 10 → 30 px | list +0 / page +400 px → list +400 / page +0 px | 52 → 81 ms | 11 → 15 ms | 16.8 → 16.7 ms |
| phone before → after | 10 → 30 px | list +298 / page +0 px → list +299 / page +0 px | 112 → 103 ms | 21 → 26 ms | 16.7 → 16.7 ms |

**What was wrong.** The panel is a flex column capped at 560 px. The search, the class pills and the column heads could all shrink, and the pills row has `overflow-x: auto`, so its minimum height was 0: the 115-row list squeezed it to 10 px and the heads to 20 px. Only the list may shrink now (`flex: none` on everything else, `min-height: 0` on the list). On desktop the panel ran past the bottom of the window, so a wheel turn over the lower rows scrolled the page. It now sizes to the room under the market name, clear of the status bar, and scrolls the page up first when that room is short.

**Phones.** Under 900 px the picker is a bottom sheet (88% of the screen) over a dimmed page. The page is locked while the sheet is open, and the list is the only thing that scrolls (`overscroll-behavior: contain`, `touch-action: pan-y`). On a touch screen the search is not focused on open, so the keyboard no longer covers half the list. The search is 16 px so iOS does not zoom when it is tapped. Rows are 56 px, two lines (symbol and leverage, then name and next release), with price and 24h change on the right.

**Cost.** Class counts come from one pass over at most 115 rows per filter. Ranking now runs once over every class, and switching class filters that result instead of ranking again. Filter time stays within run-to-run noise. The desktop open median is ~30 ms higher in this run. One `getBoundingClientRect` and a smooth `scrollBy` run on open; the first run of the same build measured 51 ms, so most of the gap is noise.

## Trade on a phone: one scrolling page, chrome that gets out of the way (Dec 9 2026) — brace-market-picker

**How measured.** A 390x844 touch phone (Playwright, iPhone 13 profile) on `/trade/SOL`, using Chromium's synthetic touch gestures (`Input.synthesizeScrollGesture`), the same as `e2e/trade-mobile.spec.ts`. Before is the live `bracemarkets.com` at `64bc6172`; after is this change under `next start`. "Chrome" is the height of fixed and sticky layers on screen, top and bottom. Tap targets are counted with a hit test: a control passes if a point 21 px above and below its centre still lands on it.

| | Before | After |
|---|---|---|
| Eight 400 px swipes from the chart down | 398, 0, 0, 0, 0, 0, 0, 0 px: stuck on the chart | 402, 403, 158 px, then the end of the page |
| Same, as a saved book with a position | stuck on the chart | reaches the account panel, which clears the Buy / Sell bar |
| Chrome while reading (scrolled down) | 99 px top (translucent) + 188 px bottom = 34% of the screen | 0 px top + 61 px bottom = 7% |
| Chrome at rest or after any scroll up | 99 px + 188 px | header + 137 px bottom (Buy / Sell bar on the tab bar, no floating AI button) |
| Terminal controls under 44 px (chart, book, account) | 37 | 11: inline text links and the chart's own release markers |
| Ticket controls under 44 px (Trade tab) | 21 | 0 |

The local header measured 135 px at rest because a build without a Privy key shows the wider "Connect wallet" button, which wraps to a third row. Live shows "Sign in", and the header is 99 px.

**What was wrong.** The chart takes 62% of the screen, and lightweight-charts handles vertical touch drags by default (`vertTouchDrag`), so a swipe that started on it never reached the page. That was the "very hard to scroll". It now pans time on a sideways drag and pinch-zooms, and leaves vertical swipes to the page. On top of that, the site header was 88% opaque, so the page showed through it. A 60 px Buy / Sell bar sat on a 76 px floating tab bar, with the 48 px Brace AI button above both, all over the content.

**Now.** While the terminal is mounted, `useMobileChrome` marks `<html>`. On phones the header is solid, and a scroll down slides the header and the tab bar off screen (transform only, 240 ms). The solid Buy / Sell bar drops to the bottom edge, and any scroll up brings everything back. Brace AI moves out of the floating button into the Chart / Book / Trade row. Phone tabs, chart timeframes, deck pills and every ticket control take a 44 px tap area: real height in the ticket, an invisible `::after` hit area where a taller control would push the layout. Size and leverage fields use 16 px text, so iOS does not zoom on focus. Desktop CSS is unchanged; every rule sits under a phone media query.

**A second trap, found on the live check.** After the first push, one 400 px swipe in eight still moved the live page 0 px: the swipe started on the account tabs. That row scrolls sideways (`overflow-x: auto`, which leaves `overflow-y` auto too), and its 1 px tab underline made it scroll 1 px vertically, so the touch scrolled the row instead of the page. The account tabs, chart toolbar, market stats strip, picker classes and swipeable deck cards now set `overflow-y: hidden`. `e2e/trade-mobile.spec.ts` swipes from the account tabs: it fails on `d585050a` live and passes now.

**Cost.** One passive scroll listener that reads `scrollY` at most once per animation frame and flips one attribute when the direction changes. Nothing reads layout, and the browser's own scrolling is untouched.

## Internal stats: batched writes and one Phoenix read per wallet (Dec 10 2026) — brace-volume-log

**How measured.** `BRACE_TEST_DATABASE_URL=postgres://localhost:5432/<db> pnpm bench lib/stats/stats.bench.ts` on an M-series Mac with Postgres 17 on localhost (so database round trips are the floor; Railway's are longer, which widens every gap). "One at a time" is the same work written the obvious way: a statement per row, an upsert per API call, a Phoenix history read per order. Phoenix is faked at a fixed 150 ms a call, its typical latency from Vercel.

| case | one at a time | batched | change |
|---|---|---|---|
| Store a 25-event beacon (p50) | 2.46 ms, 25 statements | 0.21 ms, 1 statement | 12x |
| Record 1,000 API calls (p50) | 75 ms, 1,000 upserts | 0.62 ms, 1 upsert of 20 rows | 122x |
| Read fills for 40 orders, 10 wallets, 150 ms Phoenix | 6000 ms, 40 calls | 617 ms, 10 calls | 10x |
| Dashboard report, 30 days (50k events, 5k trades) | 208 ms (every load) | <0.01 ms (memo hit, 60 s) | one query set a minute, however many loads |

| in process | p50 |
|---|---|
| `parseBeacon` (25 events: whitelist, clamp, hash) | 0.013 ms |
| `count()` per API call (what `instrument()` adds to every route) | 0.0004 ms |

**Why it matters.** Every API route now counts itself, and every page view posts a beacon. Written one row at a time, that is a database round trip inside each request. Instead, counts stay in memory and flush as one upsert at most every 10 s, after the response (`after()`), and a beacon is one multi-row insert after `/api/t` has answered 204. The reconcile job groups orders by wallet, so Phoenix sees one paged history read per trader, three at a time through the shared Phoenix rate limiter, and all verdicts go back in one `UPDATE … FROM unnest(...)`. The dashboard's report is about 20 `GROUP BY`s over indexed time ranges, run concurrently, and memoised per range for a minute.

## Light theme and Solana tone: what two themes cost (Dec 12 2026) — brace-light-solana

**How measured.** Two production builds (`pnpm build`) in the same session on an Apple-silicon Mac: the base (`decd47ab`) and the change. Sizes are the built files in `.next/static`, gzip -9. The theme-switch cost was timed in Chrome for Testing 153 at 1440×900, against `pnpm start`. Each run flips `data-theme`, forces style and layout (`getBoundingClientRect`, `getComputedStyle`), and reports the median of 10 flips.

| What | Before | After | Change |
|---|---|---|---|
| Global stylesheet (globals + pro + motion) | 48.3 KB / 11.45 KB gz | 52.5 KB / 12.61 KB gz | +1.16 KB gz: the light token block, the chart, series and grounds tokens, the sparkle icon in two fills |
| All CSS, 34 files | 453.7 KB / 81.5 KB gz | 465.7 KB / 83.4 KB gz | +1.9 KB gz: module colours now read `var(--…)` and `calc(… * var(--shade-k))` instead of literals |
| All client JS | 9,289,599 B | 9,293,676 B | +4.1 KB raw across every chunk: the toggle, `theme.ts`, `chartTheme.ts` |
| HTML per page | — | +~330 B | the inline `THEME_SCRIPT` in `<head>` (a test caps it at 400 B) |
| Requests | — | +0 | no cookie, no theme CSS file, no font, no image |

**Render.** Nothing is added to the critical path. The theme script is synchronous and tiny, and it runs before `<body>` is parsed: one `localStorage` read and one `matchMedia`. It adds no request and does not wait on the network, and every route's shell still prerenders. No user ever sees the wrong theme, so there is no second paint to fix it. Before this change, a light-system visitor got dark, and after it they get light on the first frame. `e2e/theme.spec.ts` checks this frame.

**Theme switch.**

| Page | DOM nodes | Median, 10 flips | Max |
|---|---|---|---|
| `/` (landing) | 3,219 | 10.4 ms | 13.6 ms |
| `/app` | 2,663 | 9.2 ms | 11.6 ms |
| `/trade/SOL` | 805 | 1.8 ms | 3.6 ms |

The whole switch is one style recalculation inside a single frame. During the switch, `data-theme-switching` turns transitions off, so about 400 elements with colour transitions do not each animate on their own timer, and the page repaints once. The trade chart is a canvas, so it is not restyled. It re-reads 11 tokens and calls `applyOptions` once, keeping its data and view, with no remount and no refetch. The price lines are redrawn from the same effect.

**Design choices made for cost.** One token set with a light override, not two stylesheets or a CSS-in-JS theme: there is no runtime theme object, no React context and no re-render of the tree on a switch. The toggle renders the same markup on server and client, and CSS picks the icon, so it adds no hydration work and no state. Shadows scale through `--shade-k` rather than a second set of shadow values.
