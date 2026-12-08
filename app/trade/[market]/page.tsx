import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { savedBookAddress } from "../../_lib/book";
import { requestNow } from "../../_lib/time";
import { getTerminalData } from "../_lib/data";
import { deckOrNull, loadDeck, type Deck as DeckView, type DeckSources } from "../_lib/deck";
import { DeckSkeleton } from "../_components/DeckSkeleton";
import { EventDeck } from "../_components/EventDeck";
import { Terminal } from "../_components/Terminal";
import { TerminalSkeleton } from "../_components/TerminalSkeleton";
import { WorldRoundsServer } from "../../_components/world/WorldRoundsServer";
import { WorldRoundsWait } from "../../_components/world/WorldRoundsWait";
import { world } from "@/lib/world/client";
import { roundAsset } from "@/lib/world/updown";

export async function generateMetadata({ params }: PageProps<"/trade/[market]">): Promise<Metadata> {
  const { market } = await params;
  const sym = decodeURIComponent(market).toUpperCase();
  return {
    title: `Trade ${sym} perp`,
    description: `Trade ${sym} on Phoenix with every scheduled event on the chart, what the prediction markets price for each, and the liquidation odds of your order through it.`,
  };
}

export default function TradePage({ params }: PageProps<"/trade/[market]">) {
  return (
    <div data-terminal="">
      <Suspense fallback={<TerminalSkeleton />}>
        <Body params={params} />
      </Suspense>
    </div>
  );
}

async function Body({ params }: Pick<PageProps<"/trade/[market]">, "params">) {
  const [{ market }, now, book] = await Promise.all([params, requestNow(), savedBookAddress()]);
  const sym = decodeURIComponent(market).toUpperCase();
  if (!/^[A-Z0-9]{1,16}$/.test(sym)) notFound();
  // The event deck's inputs load alongside the terminal's (all cached upstream). When they are in
  // by the time the terminal is, the deck renders in the same flush, so it paints with the market
  // instead of arriving as a late chunk (it is the phone's largest paint). Otherwise it streams on
  // its own: the chart, book and ticket never wait on the prediction venues.
  const sources = loadDeck(sym, now);
  const data = await getTerminalData(sym, now);
  if (!data) notFound();
  const mark = data.row.mark;
  const ready = await within(sources, DECK_WAIT_MS);
  const built: DeckView | null = ready !== PENDING && ready ? deckOrNull({ ...ready, mark }) : null;
  const deck =
    ready === PENDING ? (
      <Suspense fallback={<DeckSkeleton />}>
        <Deck sources={sources} mark={mark} />
      </Suspense>
    ) : built ? (
      <EventDeck deck={built} />
    ) : null;
  // World, the venue: its live Up/Down rounds for this asset (SOL, BTC, ETH, HYPE, XRP). Streams on its
  // own, so the chart, book and ticket never wait on World.
  // Off (no key), the card renders nothing, so the row is left out; on, its slot holds the card's
  // height while it streams, so the chart below does not jump when it lands.
  const asset = world().configured ? roundAsset(sym) : null;
  const worldCard = asset ? (
    <Suspense fallback={<WorldRoundsWait asset={asset} compact />}>
      <WorldRoundsServer asset={asset} compact />
    </Suspense>
  ) : null;
  return <Terminal data={data} book={book} deck={deck} world={worldCard} />;
}

/** How long the terminal holds its flush for a deck that is not in yet. */
const DECK_WAIT_MS = 40;
const PENDING = Symbol("pending");

/** The promise's value if it settles within `ms`, else PENDING. The promise must not reject. */
function within<T>(p: Promise<T>, ms: number): Promise<T | typeof PENDING> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof PENDING>((r) => (timer = setTimeout(() => r(PENDING), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

async function Deck({ sources, mark }: { sources: Promise<DeckSources | null>; mark: number | null }) {
  const src = await sources;
  const built = src ? deckOrNull({ ...src, mark }) : null;
  return built ? <EventDeck deck={built} /> : null;
}
