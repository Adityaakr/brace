import type { Metadata } from "next";
import { HedgeSection } from "./Section";

export const metadata: Metadata = {
  title: "Hedge",
  description:
    "Keep a leveraged Phoenix position at full size through a Fed decision, CPI or jobs print and buy the World contract that pays if it goes against you: priced live on your own position, with the payoff in every scenario.",
};

export default function HedgePage({ searchParams }: PageProps<"/hedge">) {
  return <HedgeSection tab="hedge" searchParams={searchParams} />;
}
