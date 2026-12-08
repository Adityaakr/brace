import type { Metadata } from "next";
import { Suspense } from "react";
import { MarketingHeader } from "../_components/SiteHeader";
import { Head, LandingFooter, Proof, Roadmap, Sources, Venue } from "../_components/landing/sections";
import { BacktestBoard } from "../_components/proof/BacktestBoard";
import s from "../_components/landing/landing.module.css";

export const metadata: Metadata = {
  title: "Proof",
  description:
    "The backtest charted release by release (touched against expected, Brier and log loss against baselines, per market and release type, the worst misses), live receipts on Solana, the venue, the data sources and a dated changelog.",
};

/** Proof: live receipts and the record, the backtest charted, the whole venue, the references, every data source, and the changelog. */
export default function Page() {
  return (
    <div data-marketing="" className={s.root}>
      <MarketingHeader />
      <Proof />
      <section id="backtest" className={`page ${s.section}`} aria-labelledby="backtest-h">
        <Head
          id="backtest-h"
          tag="Backtest"
          title="The record, release by release"
          sub="Every CPI print, jobs report and Fed decision since January 2023 replayed through the model: what it quoted half an hour before, what the price did, and where it was wrong."
        />
        <BacktestBoard />
      </section>
      <Suspense fallback={null}>
        <Venue />
      </Suspense>
      <Sources />
      <Roadmap />
      <LandingFooter />
    </div>
  );
}
