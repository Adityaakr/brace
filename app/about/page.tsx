import type { Metadata } from "next";
import { MarketingHeader } from "../_components/SiteHeader";
import { BriefQuote, Faq, LandingFooter, Security, Who } from "../_components/landing/sections";
import s from "../_components/landing/landing.module.css";

export const metadata: Metadata = {
  title: "About",
  description: "Who Brace Markets is for, how self-custody works, answers to common questions, and the hackathon brief it was built for.",
};

/** About: who it is for, self-custody, the FAQ, and the hackathon brief it answers. */
export default function Page() {
  return (
    <div data-marketing="" className={s.root}>
      <MarketingHeader />
      <Who />
      <Security />
      <Faq />
      <BriefQuote />
      <LandingFooter />
    </div>
  );
}
