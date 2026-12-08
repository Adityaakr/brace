# Design review (Dec 8 2026)

A frontend and product pass over every page at 1440, 1024 and 390 px: landing, `/app`, `/events`, an event page (`/e/fed-2026-12-09`), `/markets`, `/markets/SOL`, `/trade/SOL`, `/predictions`, `/portfolio`, `/proof`, `/how-it-works`, `/board`, `/receipts`, `/calibration`, Brace AI and the World Up/Down and Hedge flows. There is no `/odds` route (it 404s); `/markets` is the odds board.

**How.** `next build && next start`. Full-page screenshots at the three widths, before and after (Playwright, phone at 390 × 844). `node scripts/audit-10x.mjs` checks every route for horizontal overflow and for layout shift over 0.01 within 5 s of load. Before/after crops are in `docs/screens/review-*`.

**Rules held.** World and Phoenix are the venues and come first. Jupiter, Polymarket and Hyperliquid are odds data. Kalshi is off public pages: its terms prohibit public display without written consent. The brand and dark theme stay. Modeled numbers say they are modeled. Nothing is invented.

## What was wrong, and what changed

### 1. Kalshi was shown in public
Kalshi appeared in the Predictions "odds from" chips, a Kalshi board tab (`/markets/predictions`), a market page's "Kalshi odds" card, an event's "also priced" line, the AI's sources and the landing's data sources.
- Kalshi display is opt-in now (`KALSHI_PUBLIC_DISPLAY=1`, only with written consent). It is not fetched unless that flag is set.
- The board tab and its components are gone. `/markets/predictions` redirects to `/predictions`, and every public chip, line, prompt and doc names Jupiter, Polymarket and Hyperliquid only.
- e2e asserts no "Kalshi" text on the landing and on `/predictions`.

### 2. The trade deck's event card had an empty bottom, and its countdown looked clipped
Before: `review-before-captain-18.jpg`. After: `review-after-deck-1024.jpg`.
- The event card is as tall as its row, and its blocks spread over the spare height instead of leaving a band at the foot.
- The countdown never wraps. Each digit's tick now settles in place: it used to start 0.42 em high, which read as a clipped digit.
- When World prices the event, the crowd card leads with World. The read-only odds drop to one line of chips (source, lead, 24 h change, other venues), instead of a second full block that repeated World's numbers.

### 3. World Up/Down tiles overflowed
Before: `review-before-captain-21.jpg` ("Down >99% 100¢" ran out of its button). After: `review-after-world-tiles-390.jpg`.
- Each round is a container. Its odds sit beside the details only when the tile is at least 400 px wide; otherwise they stack. Up and Down are equal columns with a minimum 44 px height, and their figures shrink and ellipsize rather than overflow.
- While World streams, the card's skeleton is its own markup (`WorldRoundsWait`), so it is the same height as the live card at every width. The fixed `min-height` guesses no longer match since the tiles reflow by container width.

### 4. The Hedge section was cramped and hard to follow
Before: `review-before-captain-23.jpg` and `review-before-event-hedge-1440.jpg`. After: `review-after-event-hedge-1440.jpg`.
- The section is now numbered steps: 1. your position on Phoenix; 2. what it pays back; 3. the bracket that pays (chips, not a second bar list); then where you live, only when World needs it.
- A summary box reads "You pay $1.32 → You get back $101, if the Fed's decision is …", with the contract price, size on the book and quote age under it.
- The country field is full width, labelled, uppercase, with an example, so it is no longer a cut-off placeholder.
- World's event market above is one list: label, "buy X¢", a full-width bar and the probability, with the lead bracket highlighted.

### 5. Chart axes printed arbitrary numbers
Before: `review-before-chart-ticks-1024.jpg` (98.284, 84.961, 71.059). After: `review-after-chart-ticks-1024.jpg` (100, 80).
- `niceTicks` (`app/_lib/format.ts`, unit-tested) picks round steps of 1, 2, 2.5 or 5 × 10ⁿ. The market chart and the landing hero chart both use it.

### 6. Predictions' summary strip clipped at 1024
Before: `review-before-predictions-strip-1024.jpg`: six cells squeezed into one row, the venue chip clipped, "Read · every minute" wrapped over three lines. After: `review-after-predictions-strip-1024.jpg`.
- Below 1360 px it is two rows of three (figures, then venues, sources and freshness). Labels never wrap.

### 7. The phone trade page hid its figures and repeated its sign-in
Before/after: `review-before-trade-390.jpg`, `review-after-trade-390.jpg`.
- The market strip (mark, oracle, 24 h change, volume, open interest, funding) scrolled sideways under a hidden scrollbar, cutting "Open intere…" at the edge. On phones it is now a 3 × 2 grid with every figure on screen.
- A signed-out visitor saw three "Connect a wallet" buttons: ticket, Positions tab and Account panel. The Account panel now says what signing in adds and points to the other two.

### 8. Phone navigation gave no hint it scrolls
- The section row and the category row cut off at the right edge ("Por…", "Rat…") with nothing to say more was there. Both rows now fade at the right edge and pad their end, so the last item scrolls clear of the fade.

### 9. Labels that overstated or repeated
- An event's "Outcomes and modeled moves" table showed a fixed Polymarket read as if it were live. It now carries the Modeled badge and a "Dec 3" tag on each market figure, and says the live odds are above.
- Every pending receipt repeated the same sentence. Each now says when its own quotes freeze (an hour before that release).
- `/app`'s "All 32 questions" link broke over two lines beside its heading. Section links stay on one line.

### 10. The event hero wasted its clock box
- The clock box stretches to the hero's height and centred its content, leaving bands above and below. The countdown now leads at the top, and the alert, source and AI actions sit on its floor. It stays at 32 px: at 40 px it became the page's largest paint and, because it re-renders at hydration, moved LCP from 96 to 356 ms (see `docs/PERF.md`).

### 11. Loading boxes that did not match what loaded
- The trade deck's skeleton was 330 / 480 / 470 px, against a deck measured at 464–500 / 637–690 / 522–597 px. On a slow deck stream the market header jumped about 90 px on phones. The skeleton now takes the measured height at each breakpoint.

### 12. One spacing and type scale
- `app/globals.css` defines the scales the app screens use: spacing (`--s-1` to `--s-8`, a 4 px base) and type (`--fs-label` 11, `--fs-small` 12, `--fs-body` 13.5, `--fs-title` 15, `--fs-section` 18, `--fs-figure` 24).
- The World components rebuilt here use them, and new work should too. Older modules still carry literal pixel values that match these steps; they move over as they are touched.

## Checked and left as is
- `/events` at 1024: the empty band in the before capture is lazy rows that had not rendered when the full-page capture ran. They render on scroll.
- Portfolio at 390: the signed-out card's text is 14.7 px. The 390 captures are at 1.5× scale.
- The event page's side rail is already sticky.

## Verification
- `pnpm typecheck`, `pnpm lint` and `pnpm test`: 97 files, 872 tests.
- e2e against the prod build: 129 passed, 11 skipped.
- `audit-10x.mjs` on all 13 routes × 3 widths: no horizontal overflow. Shifts over 0.01 come and go with upstream timing on this laptop. One cause: the consensus feed answered 429 here, so some cards streamed late.
