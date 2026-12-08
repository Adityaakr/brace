import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { world } from "@/lib/world/client";
import { parseRoundSlug, type WorldMarketView } from "@/lib/world/market";
import { roundAsset, WINDOW_LABEL, type RoundWindow } from "@/lib/world/updown";
import { liveRoundTicker, servedEvent, worldMarketView } from "@/lib/world/view";
import { requestNow } from "../../_lib/time";
import { WorldMarketPage } from "../../_components/world/market/WorldMarketPage";
import { worldRegionBlock } from "../../_components/world/WorldRoundsServer";

/**
 * /world/<market>: one World market, shareable. <market> is a World market
 * ticker (WXSOL15M-26DEC081400-15, WXFEDTARGET-26DEC-I25) or a rolling round
 * slug (sol-15m, btc-5m, eth-1h) that always opens the live round. The same
 * view the trade page opens in a dialog: the market, its countdown and price
 * to beat, the price line, the book, fills, rules, the ticket and Brace AI's
 * summary. Only markets Brace offers are served (World's Up/Down rounds on
 * the five assets, and the Fed decision).
 */

/** How long the page waits for World before streaming the view in from the browser instead. */
const WAIT_MS = 1_500;

function describe(raw: string): { title: string; description: string } | null {
  const slug = parseRoundSlug(raw);
  if (slug && roundAsset(slug.asset)) {
    const w = WINDOW_LABEL[slug.windowMin as RoundWindow] ?? `${slug.windowMin} min`;
    return {
      title: `${slug.asset} Up or Down, ${w} · World`,
      description: `Trade World's live ${slug.asset} ${w} Up/Down round from Brace: the price to beat, the countdown, the book, recent fills and Brace AI's read against your Phoenix positions.`,
    };
  }
  const served = servedEvent(raw);
  if (!served) return null;
  if (served.kind === "round")
    return {
      title: `${served.asset} Up or Down, ${WINDOW_LABEL[served.windowMin as RoundWindow] ?? `${served.windowMin} min`} · World`,
      description: `One World ${served.asset} Up/Down round: price to beat, book, fills and Brace AI's read against your Phoenix positions.`,
    };
  return {
    title: `Fed decision on World · ${raw}`,
    description: "One outcome of World's Fed decision market: odds over the week, the book, fills, rules and Brace AI's read against your Phoenix positions.",
  };
}

export async function generateMetadata({ params }: PageProps<"/world/[market]">): Promise<Metadata> {
  const raw = decodeURIComponent((await params).market);
  const d = describe(raw);
  return d ? { title: d.title, description: d.description } : { title: "World market" };
}

export default function Page({ params }: PageProps<"/world/[market]">) {
  return (
    <div className="screen" style={{ paddingTop: 20 }}>
      <nav className="small muted" aria-label="Breadcrumb" style={{ marginBottom: 14 }}>
        <Link href="/predictions" className="link">
          Predictions
        </Link>{" "}
        › World
      </nav>
      <Suspense fallback={<div aria-busy="true" style={{ minHeight: 640 }} />}>
        <Body params={params} />
      </Suspense>
    </div>
  );
}

async function Body({ params }: Pick<PageProps<"/world/[market]">, "params">) {
  const [{ market }, now, restricted] = await Promise.all([params, requestNow(), worldRegionBlock()]);
  const raw = decodeURIComponent(market);
  const slug = parseRoundSlug(raw);
  if (slug ? !roundAsset(slug.asset) : !servedEvent(raw)) notFound();
  const id = slug ? raw.toLowerCase() : raw;
  let initial: WorldMarketView | null = null;
  if (world().configured) {
    initial = await within(
      (async () => {
        const ticker = slug ? await liveRoundTicker(slug.asset, slug.windowMin, world(), now) : raw;
        return ticker ? worldMarketView(ticker, world(), { now }) : null;
      })(),
      WAIT_MS,
    );
  }
  return <WorldMarketPage id={id} initial={initial} restricted={restricted} />;
}

async function within<T>(p: Promise<T | null>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p.catch(() => null), new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}
