import type { Metadata } from "next";
import { Suspense } from "react";
import { MarketingHeader } from "../_components/SiteHeader";
import { LandingFooter, Proof, Roadmap, Sources, Venue } from "../_components/landing/sections";
import s from "../_components/landing/landing.module.css";

export const metadata: Metadata = {
  title: "Proof",
  description: "Live receipts, every open Phoenix position priced into the next release, who is asking for this, the data sources, and a dated changelog of what is live.",
};

/** Proof: live receipts and the record, the whole venue, the references, every data source, and the changelog. */
export default function Page() {
  return (
    <div data-marketing="" className={s.root}>
      <MarketingHeader />
      <Proof />
      <Suspense fallback={null}>
        <Venue />
      </Suspense>
      <Sources />
      <Roadmap />
      <LandingFooter />
    </div>
  );
}
