import type { Metadata } from "next";
import { HedgeSection } from "../Section";

export const metadata: Metadata = {
  title: "Neutralize",
  description:
    "Cut leverage, go flat or add margin before a Fed decision, CPI or jobs print, and put the position back after: priced live on your own Phoenix position, with the liq odds and the payoff before and after.",
};

export default function NeutralizePage({ searchParams }: PageProps<"/hedge/neutralize">) {
  return <HedgeSection tab="neutralize" searchParams={searchParams} />;
}
