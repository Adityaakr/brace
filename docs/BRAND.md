# Brace Markets brand

The product is **Brace Markets**. Its mark is two square brackets around a diamond: the brackets are the brace, the diamond is the event on the chart. Together they show a position braced for the event, which is what the product does.

![The mark on dark and light, in accent and in one ink, the app icons at real size, and the lockups](brand/mark.png)

Everything here comes from one file, [`app/_lib/brand.ts`](../app/_lib/brand.ts). It holds the name, the mark's paths and its colours. The header and footer, the social cards and every static icon read from it, and `pnpm brand` regenerates the icons from it. [`brand.test.ts`](../app/_lib/brand.test.ts) fails if a committed icon no longer matches the geometry.

## The name

| Write | Where | Examples |
|---|---|---|
| **Brace Markets** | Anywhere the product names itself, and the first mention on a surface that introduces it | page titles and the `· Brace Markets` title suffix, meta descriptions, `og:site_name`, the wordmark, the hero line, the footer legal line, "What is Brace Markets?", "What Brace Markets is" on the terms page, the sign-in sheet ("Sign in to Brace Markets"), notification and email titles, share titles, the home link's label |
| **Brace** | Running copy after that, possessives, and compound names | "Brace never holds a key", "Brace's model", "Brace wallet", "Brace receipt", "Brace event risk" |
| **Brace** | Labels that home screens cut short | the manifest `short_name` and the iOS home-screen title (both cut near twelve characters) |

The headline stays as it is: "Trade perps with every event priced in." ([`headline.ts`](../app/_lib/headline.ts)). The page title is the name, then the headline.

## The mark

**Geometry.** The mark is drawn on a 32-unit grid and spans units 4 to 28, so it is square.
- Each bracket is a stem with two arms 8 units long.
- The diamond is centred, half the mark's height, and clear of the stems by at least 2 units.
- The mark comes in two weights:
  - **Display weight** (3.5-unit stems): the header, footer, social cards and docs.
  - **Icon weight** (4-unit stems, every coordinate even): favicons and app icons. At 16 px every edge then lands on a whole pixel, so the tab icon stays sharp.

**Colour.**

| Part | On dark | On light | One ink |
|---|---|---|---|
| Brackets | `#ffffff`, or the text colour in the app (`currentColor`) | `#0e0e0e` | the ink |
| Diamond | vertical gradient `#40f1f0` → `#9ff6ef` (56%) → `#ff8b73`: the template's cyan to its coral | `#0a9e9d` → `#e85d40`, deepened to keep 3:1 against white | the ink |
| App-icon tile | `#0e0e0e`, corner radius 7 of 32 | the same tile | — |

**Sizes.**
- Tab icons, app icons and badges always use the tile (`app/icon.svg`), drawn for 16 px and checked there pixel by pixel.
- In the UI the bare mark sits straight on the page or card colour at 22 px and up: 24 in the header, 22 on the landing's sources card, 30 in the footer.
- Leave clear space of half the mark's width on every side, except inside a lockup.

**Don't:**
- put it back in a coin or circle
- round the bracket corners
- add a gradient to the brackets
- set the diamond in a third colour
- stretch it out of square

## The lockup

Mark, then "Brace Markets" in Inter Tight 600. "Markets" is set in 500 at 60% white so the short form still leads. Type size is 0.78 × the mark's height, and the gap is 0.4 × the mark's height. In code it is `<Wordmark size={24} />` ([`Brand.tsx`](../app/_components/Brand.tsx)). The header uses 24, the footer 30 and the social cards 44.

## Files

`pnpm brand` ([`scripts/brand-assets.tsx`](../scripts/brand-assets.tsx)) writes all of these. Commit what it writes.

| File | Size | Use |
|---|---|---|
| `app/icon.svg` | 450 B | Browser tab, any size (rounded tile, icon weight) |
| `app/favicon.ico` | 1.4 KB | 16, 32 and 48 px PNGs in one `.ico`, for agents that ask for `/favicon.ico` |
| `app/apple-icon.png` | 1.7 KB | iOS home screen, 180 px, full bleed (iOS rounds it) |
| `public/brand/icon-192.png`, `icon-512.png` | 2.9 / 9.4 KB | Manifest icons, also the push notification icon and the email header |
| `public/brand/icon-maskable-512.png` | 4.4 KB | Manifest `maskable`: the mark sits inside the 80% safe circle |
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

## How it was chosen

The old mark was curly braces with a level line on a pastel coin. The brief was a mark that reads as a brace and as a market bar or event marker, and that works:
- at 16 px and large
- in one ink and in the accent
- on dark and on light

Four concepts were drawn by hand as SVG on the same grid. Each was rasterised at a true 16 and 32 px to see what survives.

![Four concepts at display size, on dark and light, in one ink, and rasterised at 16 and 32 px](brand/concepts.png)

- **A · Braced candle.** A candlestick in square brackets. It reads at 16 px and says "markets", so it went on to refinement.
- **B · Depth B.** A stencil B made of two order-book depth bars. It is a strong letter, but nothing about it says brace or event, and it looks like many other B marks.
- **C · Spike brace.** A horizontal brace whose point is the price spike at the event. It reads as a stick figure. Rejected.
- **D · Event window.** Square brackets around a diamond. It is the cleanest at every size and in one ink, so it also went on to refinement.

![Refinements of A and D](brand/refinements.png)

Refining showed:
- **A:** once the candle's corners were softened it became a popsicle (as a hammer candle) or a syringe (centred).
- **D:** the event line through the diamond (D2) reads as a plus at 16 px, and rounded brackets (D3) lose the bracket's edge.
- **The final mark:** D5's tall brackets with a diamond half their height, given two weights: one for display and a pixel-snapped one for icons.

## In context

| | Desktop | Phone |
|---|---|---|
| Landing header | [brand-landing-header-desktop.jpg](screens/brand-landing-header-desktop.jpg) | [brand-landing-header-phone.jpg](screens/brand-landing-header-phone.jpg) |
| App header | [brand-app-header-desktop.jpg](screens/brand-app-header-desktop.jpg) | [brand-app-header-phone.jpg](screens/brand-app-header-phone.jpg) |
| Landing footer | [brand-landing-footer-desktop.jpg](screens/brand-landing-footer-desktop.jpg) | [brand-landing-footer-phone.jpg](screens/brand-landing-footer-phone.jpg) |
| The mark in the landing's scan card | [brand-scan-desktop.jpg](screens/brand-scan-desktop.jpg) | [brand-scan-phone.jpg](screens/brand-scan-phone.jpg) |

Social cards: [home](brand/og-home.jpg) and [liquidation board](brand/og-board.jpg).

![The home social card](brand/og-home.jpg)
