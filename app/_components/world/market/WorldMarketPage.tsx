"use client";

import { useRouter } from "next/navigation";
import type { WorldMarketView } from "@/lib/world/market";
import { WorldMarketPane } from "./WorldMarketView";

/** The market view as its own page: picking another round or bracket moves the URL with it. */
export function WorldMarketPage({ id, initial, restricted }: { id: string; initial: WorldMarketView | null; restricted: string | null }) {
  const router = useRouter();
  return <WorldMarketPane key={id} id={id} initial={initial} restricted={restricted} headingLevel={1} onNavigate={(next) => router.push(`/world/${encodeURIComponent(next)}`, { scroll: false })} />;
}
