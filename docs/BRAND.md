# Brace Markets brand

The product is **Brace Markets**. Its mark is a geometric **B** whose two counters open to opposite sides: the top one to the left, the bottom one to the right, like two moves braced against each other. Where the counters meet they cut a four-point star, the event the position is braced for. It is one closed outline with no holes, so it holds up in one ink, at 16 px and as a mask.

![The mark on dark and light, the app icon from 16 to 128 px, the one-ink badge and the lockups](brand/mark.png)

Everything here comes from one file, [`app/_lib/brand.ts`](../app/_lib/brand.ts). It holds the name, the mark's outline and its colours. The header and footer, Brace AI's avatar, the social cards and every static icon read from it, and `pnpm brand` regenerates the icons from it. [`brand.test.ts`](../app/_lib/brand.test.ts) fails if a committed icon no longer matches the outline.

## The name

| Write | Where | Examples |
|---|---|---|
| **Brace Markets** | Anywhere the product names itself, and the first mention on a surface that introduces it | page titles and the `· Brace Markets` title suffix, meta descriptions, `og:site_name`, the wordmark, the hero line, the footer legal line, "What is Brace Markets?", "What Brace Markets is" on the terms page, the sign-in sheet ("Sign in to Brace Markets"), notification and email titles, share titles, the home link's label |
| **Brace** | Running copy after that, possessives, and compound names | "Brace never holds a key", "Brace's model", "Brace wallet", "Brace receipt", "Brace event risk" |
| **Brace** | Labels that home screens cut short | the manifest `short_name` and the iOS home-screen title (both cut near twelve characters) |

The headline is "Stay leveraged. Hedge all the news." ([`headline.ts`](../app/_lib/headline.ts), Dec 8, 2026; it replaced "Liquidation risk has a calendar."). On the landing hero it is set in Geist, a precise grotesk (700 for "Stay leveraged.", 600 for the line under it, tracked in; Dec 9, 2026, chosen over Inter Tight and Manrope, rendered side by side in the real hero, after the captain rejected the Newsreader serif of Dec 8), as "Stay leveraged." over "~~Survive~~ Hedge all the news." ([`HeroHeadline.tsx`](../app/_components/landing/HeroHeadline.tsx)): "Survive" paints plainly, a tapered violet marker mark with a soft glow is drawn through it, and the word recedes (dim and slightly soft); then "Hedge" (the violet accent) and "all the news." (the headline gradient) rise in. After that the verb and the rest flip through `HERO_FLIPS`, about 2.6 s each: "Hedge all the news.", "Protect your positions.", "Hedge every event.", "Neutralize the Fed.", "Hedge CPI.", then back. Each word sits in a window clipped to its line: the old word lifts out and fades, then the new one rises into place, so two words are never on screen together, and nothing is rotated or scaled. The line re-centres with a transform as its width changes, so the layout never moves. From 900 px the second line is one row; below that it breaks after the verb, and under 390 px the type shrinks with the screen so "Survive Neutralize" stays inside the gutters. Flipping pauses while the tab is hidden or the hero is off screen; with reduced motion the struck line shows at once and never flips. The struck word and the flips are hidden from screen readers, so the heading reads "Stay leveraged. Hedge all the news." `e2e/motion.spec.ts` checks the first line, the flip to "Protect your positions.", that the subline under the h1 never moves, the stable accessible name, that reduced motion never flips, and, at 360, 768 and 1440 px, every flip frozen at a quarter, half and three quarters: no two words overlap, none is scaled, and none leaves the screen (that test fails on the Dec 8 serif hero). Measured locally on a production build on Dec 9, 2026 (4x CPU throttle, 360 to 1920 px, 12 s of flipping): the h1 is the LCP from 390 px up at about 0.2 s, and at 360 px the static subline under it is; the only layout shift is the font swap, 0 on phones and at most 0.002 (768 px). Every plain-text place (page title, meta and social descriptions, the OG card, the footer, the sign-in sheet, the README and `llms.txt`) uses that plain line. Under the hero headline sits the subline "See your liquidation odds through every Fed, CPI and earnings release, and hedge on World in one tap without closing your position."; the meta description is the headline, then the subline. `e2e/smoke.spec.ts` ("one headline everywhere") checks that the hero's accessible name, the footer, title, meta and social descriptions and the OG card's alt text agree, on desktop and phone.

## The mark

**Geometry.** One path on a grid 100 units wide and 86.2 tall (`MARK_PATH`). It was traced from the approved wordmark artwork and redrawn as clean straight lines and arcs: the slanted top-left terminal, the star's four cusps at the middle of the letter, the open lower counter's tail.

**Colour.**

| Ground | Fill |
|---|---|
| Dark (the app, social cards, app icons) | Lit from the top right: `#ffffff` → `#ebe6ff` → `#8b6cff` (the brand violet) in the lower-left fold, as in the rendered 3D mark |
| Light (print, README on light) | One ink, `#0e0e0e`, as in the printed wordmark |
| Light theme (in the app) | Ink lit to violet: `#15131c` → `#2d1f55` → `#8b6cff`, from the `--mark-*` tokens in `app/globals.css` ([DESIGN-FRAMER.md](DESIGN-FRAMER.md#light-and-dark-dec-12-2026)). Static files (icons, OG cards) keep the dark mark |
| One ink (badges, masks) | The ink, nothing else |
| App-icon tile | `#0e0e0e`, corner radius 7 of 32; the mark 24 units wide, centred |

**Sizes.**
- Tab icons, app icons and badges use the tile (`app/icon.svg`).
- In the UI the bare mark sits straight on the page or card colour. `size` is its height; it is 1.16 times as wide.
- Leave clear space of half the mark's height on every side, except inside a lockup.

**Don't:**
- put it in a coin or circle
- close either counter
- add a third colour or a gradient on light
- stretch it out of proportion

## The lockup

Mark, then "Brace Markets" in Inter Tight 600, one ink, as in the printed wordmark. The mark is 0.86 times the type's size prop tall and the gap is 0.42 of it. In code it is `<Wordmark size={24} />` ([`Brand.tsx`](../app/_components/Brand.tsx)). The header uses 24, the footer 30 and the social cards 44.

## Files

`pnpm brand` ([`scripts/brand-assets.tsx`](../scripts/brand-assets.tsx)) writes all of these. Commit what it writes.

| File | Size | Use |
|---|---|---|
| `app/icon.svg` | 0.9 KB | Browser tab, any size (rounded tile) |
| `app/favicon.ico` | 1.4 KB | 16, 32 and 48 px PNGs in one `.ico`, for agents that ask for `/favicon.ico` |
| `app/apple-icon.png` | 1.7 KB | iOS home screen, 180 px, full bleed (iOS rounds it) |
| `public/brand/icon-192.png`, `icon-512.png` | 2.9 / 9.4 KB | Manifest icons, also the push notification icon and the email header |
| `public/brand/icon-maskable-512.png` | 14 KB | Manifest `maskable`: the mark sits inside the 80% safe circle |
| `public/brand/badge-96.png` | 0.5 KB | Android notification badge: white on transparent, Android tints it |
| `public/brand/mark.svg`, `mark-light.svg`, `mark-mono-white.svg`, `mark-mono-black.svg` | 0.2–0.4 KB | The bare mark, for docs and press |
| `public/brand/logo-dark.png`, `logo-light.png` | 5–6 KB | The lockup at 2x: README, the Privy sign-in sheet |
| `app/manifest.ts` | — | `/manifest.webmanifest`: name Brace Markets, short name Brace, opens on `/app` |

**Where the brand shows up:**
- **Header and footer:** `Wordmark` in [`SiteHeader.tsx`](../app/_components/SiteHeader.tsx) and the landing footer.
- **Social cards:** the lockup leads every card ([`_og/frame.tsx`](../app/_og/frame.tsx)), set in Inter Tight on the site's palette.
- **Sign-in:** Privy shows `logo-dark.png` and "Sign in to Brace Markets" ([`PrivyBridge.tsx`](../app/_components/auth/PrivyBridge.tsx)).
- **Notifications:** push notifications use the icon and badge ([`public/sw.js`](../public/sw.js)).
- **Email:** alert emails open with the icon and "Brace Markets · pre-event alert" ([`lib/alerts/channels.ts`](../lib/alerts/channels.ts)).

## Status marks: the star, not a dot

Brace draws no coloured status dots. A state is a symbol or a word:

| State | Mark | Where |
|---|---|---|
| Running now (live data, an event in its window, a streaming answer, a step in progress) | The **live mark**: the four-point star where the mark's counters meet, the event a position is braced for. One CSS mask (`--brace-star`, `.live-dot` in `app/globals.css`) in the state's colour; it twinkles (dims, shrinks, turns a quarter) through the `.live-dot` primitive in `app/motion.css`, and stands still under reduced motion | Live chips on the landing, roadmap and How it works; the header's next event; events in their window; Brace AI's pill, running step and streaming caret; a play step that is running; the release on the Neutralize timeline |
| Connection | `signal`, or `offline` struck through (`Icon.tsx`) | The app status bar |
| Play steps | The trigger's icon (bolt now, clock at a time, target on an outcome, odds on a line), then a check or a cross (`LegMark.tsx`) | The Neutralize ticket and armed plays |
| Armed plays badge | A clock while steps wait, a bell when one is due | The app header |
| Roadmap stages | The star (Live), a clock (Next), a calendar (Later) | `app/_components/landing/Changelog.tsx` |

Data marks stay: a chart's last value, legend swatches (squares) and the
phone calendar's impact ticks (short bars). Checked Dec 8 2026 on a local
production build, desktop 1440 and phone 390.

## How it was chosen

The first Brace mark was square brackets around a diamond, chosen from four hand-drawn concepts ([concepts](brand/concepts.png), [refinements](brand/refinements.png)). On Dec 8 2026 the B replaced it: the captain's artwork for Brace Markets, a rendered 3D mark (white and violet) and a flat printed wordmark. The flat wordmark gave the outline; the 3D render gave the colour on dark.

## In context

| | Desktop | Phone |
|---|---|---|
| Landing header | [brand-landing-header-desktop.jpg](screens/brand-landing-header-desktop.jpg) | [brand-landing-header-phone.jpg](screens/brand-landing-header-phone.jpg) |
| App header | [brand-app-header-desktop.jpg](screens/brand-app-header-desktop.jpg) | [brand-app-header-phone.jpg](screens/brand-app-header-phone.jpg) |
| Landing footer | [brand-landing-footer-desktop.jpg](screens/brand-landing-footer-desktop.jpg) | [brand-landing-footer-phone.jpg](screens/brand-landing-footer-phone.jpg) |
| The mark in the landing's scan card | [brand-scan-desktop.jpg](screens/brand-scan-desktop.jpg) | [brand-scan-phone.jpg](screens/brand-scan-phone.jpg) |

Social cards: [home](brand/og-home.jpg) and [liquidation board](brand/og-board.jpg).

![The home social card](brand/og-home.jpg)
