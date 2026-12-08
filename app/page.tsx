import type { Metadata } from "next";
import { Suspense } from "react";
import { MarketingHeader } from "./_components/SiteHeader";
import { RevealOnce } from "./_components/motion/RevealOnce";
import { Faq, FinalCta, Hero, LandingFooter, LiveSections, Proof, Roadmap, Security, Sources, Venue, Who, WhySolana } from "./_components/landing/sections";
import { WorldSection } from "./_components/landing/WorldSection";
import { SITE_DESCRIPTION, SITE_TITLE } from "./_lib/headline";
import s from "./_components/landing/landing.module.css";

const TITLE = SITE_TITLE;
const DESCRIPTION = SITE_DESCRIPTION;

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION },
  twitter: { title: TITLE, description: DESCRIPTION },
};

/*
 * The landing page, in the Nebulink template's language (docs/DESIGN-FRAMER.md),
 * in its full one-page order (the sections live in ./_components/landing/sections.tsx;
 * /how-it-works, /proof and /about reuse them):
 *   Hero + live dashboard → the next event and one live liq odds number
 *   Live strips           → Phoenix marks, then what the crowd expects
 *   Why events matter     → sourced numbers and a live demo card
 *   Markets, Events       → every perp with its next event; the week from the calendar
 *   Next events, priced   → the next high-impact events: crowd odds, markets moved, 20x liq odds
 *   How it works          → four steps, then "Try it in 60 seconds"
 *   Inside the app        → three screens of the public app, then Fix my odds, alerts and Brace AI
 *   Liq odds, explained   → a toy on a real market: leverage vs odds, with the backtest's observed counts
 *   The whole venue       → every open Phoenix position priced into the next release (venue scan)
 *   Why Solana            → five claims, each linked to its proof
 *   Self-custody, Data sources, Who it's for
 *   Proof                 → the backtest, the latest receipt, live receipts, this week, who has asked for this
 *   Roadmap, FAQ, final CTA, footer
 * Every number is live data, live model output, or a sourced figure with its source linked beside it.
 * Where a live value is unavailable the sentence that needs it is left out.
 */
export default function Landing() {
  return (
    <div data-marketing="" data-reveal-once="" className={s.root}>
      <RevealOnce />
      <MarketingHeader />
      <Hero />
      <Suspense fallback={<div className={s.tickerWrap} style={{ minHeight: 112 }} aria-busy="true" />}>
        <LiveSections />
      </Suspense>
      <WorldSection />
      <Suspense fallback={null}>
        <Venue />
      </Suspense>
      <Suspense fallback={<div className={s.section} style={{ minHeight: 640 }} aria-busy="true" />}>
        <WhySolana />
      </Suspense>
      <Security />
      <Sources />
      <Who />
      <Proof />
      <Roadmap />
      <Faq />
      <FinalCta />
      <LandingFooter />
    </div>
  );
}
