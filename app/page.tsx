import type { Metadata } from "next";
import { Suspense } from "react";
import { MarketingHeader } from "./_components/SiteHeader";
import { FinalCta, Hero, HomeLive, HomeProof, LandingFooter, WhySolana } from "./_components/landing/sections";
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
 * The homepage, six sections (the rest moved to /how-it-works, /proof and
 * /about, linked from the header and the footer):
 *   Hero          → the next event and one live liq odds number
 *   Liq odds      → the live slider on a real market, with the backtest's observed counts
 *   How it works  → four steps
 *   Proof         → the backtest, the latest receipt and its Solana commitment
 *   Why Solana    → five claims, each linked to its proof
 *   Start         → sign in, or open the app
 * Every number is live data, live model output, or a sourced figure with its source linked beside it.
 */
export default function Landing() {
  return (
    <div data-marketing="" className={s.root}>
      <MarketingHeader />
      <Hero />
      <Suspense fallback={<div className={s.section} style={{ minHeight: 1400 }} aria-busy="true" />}>
        <HomeLive />
      </Suspense>
      <HomeProof />
      <Suspense fallback={<div className={s.section} style={{ minHeight: 640 }} aria-busy="true" />}>
        <WhySolana />
      </Suspense>
      <FinalCta />
      <LandingFooter />
    </div>
  );
}
