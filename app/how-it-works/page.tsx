import type { Metadata } from "next";
import { Suspense } from "react";
import { MarketingHeader } from "../_components/SiteHeader";
import { HowLive, LandingFooter } from "../_components/landing/sections";
import s from "../_components/landing/landing.module.css";

export const metadata: Metadata = {
  title: "How it works",
  description: "Why release windows liquidate leveraged traders, the next events priced, every Phoenix market with its next event, the week ahead, and the app.",
};

/** How it works: the landing's explanatory sections, on live data. The four steps lead the homepage. */
export default function Page() {
  return (
    <div data-marketing="" className={s.root}>
      <MarketingHeader />
      <Suspense fallback={<div className={s.section} style={{ minHeight: 1600 }} aria-busy="true" />}>
        <HowLive />
      </Suspense>
      <LandingFooter />
    </div>
  );
}
