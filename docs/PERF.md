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
