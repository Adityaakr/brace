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
