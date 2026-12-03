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

**Open item (UI layer):** the 14-position wallet page is 336 KB of HTML, of
which ~220 KB is the inline RSC payload (every event's position cards and
scenario tables are serialised twice: HTML and flight data). Rendering only
the selected event's cards server-side would cut it roughly 4×.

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
