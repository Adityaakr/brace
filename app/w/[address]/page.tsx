import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AlertOptIn } from "../../_components/alerts/AlertOptIn";
import { AddressForm } from "../../_components/address-form";
import { Countdown } from "../../_components/Countdown";
import { BandChip, ModeledBadge, OddsFigure, OddsPair } from "../../_components/Odds";
import { PositionCard } from "../../_components/Position";
import { ScenarioTable } from "../../_components/ScenarioTable";
import { ShareButton } from "../../_components/ShareButton";
import { RememberBook } from "../../_components/shell/SideNav";
import { DemoTour, TourButton } from "../../_components/tour/DemoTour";
import { SlateSkeleton, phaseOf } from "../../_components/Slate";
import { getWalletView, type WalletError } from "../../_lib/data";
import { requestNow } from "../../_lib/time";
import { band, fmtAgo, fmtDayEt, fmtEt, fmtLev, fmtLiqMove, fmtMultiple, fmtProb, fmtUsd, shortAddr } from "../../_lib/format";
import type { EventExposure, Position, PositionOdds } from "../../_lib/model";
import { neutralizeHref } from "../../_lib/links";
import { RiskMatrix } from "../../_components/book/RiskMatrix";
import s from "./wallet.module.css";


export async function generateMetadata({ params }: PageProps<"/w/[address]">): Promise<Metadata> {
  const { address } = await params;
  const name = address === "demo" ? "Demo wallet" : shortAddr(decodeURIComponent(address));
  return {
    title: `${name}: liq odds this week`,
    description: "Modeled odds that this week's jobs report, Fed decision and CPI liquidate each Phoenix position in this wallet.",
  };
}

export default function WalletPage({ params, searchParams }: PageProps<"/w/[address]">) {
  return (
    <div className="page">
      <Suspense fallback={<WalletSkeleton />}>
        <Wallet params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Wallet({ params, searchParams }: Pick<PageProps<"/w/[address]">, "params" | "searchParams">) {
  const [{ address: raw }, sp] = await Promise.all([params, searchParams]);
  const address = decodeURIComponent(raw).trim();
  const now = await requestNow();
  const res = await getWalletView(address, now);
  if (!res.ok)
    return (
      <div className={s.wrap}>
        <WalletErrorState address={address} error={res.error} />
      </div>
    );

  const { wallet, exposures } = res.data;
  const live = exposures.filter((x) => phaseOf(x.event, now) !== "done");
  const wanted = typeof sp.e === "string" ? sp.e : undefined;
  const movers = live.filter((x) => x.odds.length > 0);
  const selected = movers.find((x) => x.event.slug === wanted) ?? movers[0] ?? live[0] ?? exposures[0];
  // Riskiest first: the trader's eye goes to the top, and big books stay light
  // (full cards for the first few, a compact table for the rest).
  const ranked = selected
    ? wallet.positions
        .map((p) => ({ p, o: selected.odds.find((o) => o.market === p.market && o.side === p.side) }))
        .sort((a, b) => (b.o?.withEvent ?? -1) - (a.o?.withEvent ?? -1) || b.p.notional - a.p.notional)
    : [];
  // Full cards for positions the event can plausibly liquidate (at least 3,
  // at most 6); the rest of the book reads better as one compact table.
  const atRisk = ranked.filter((r) => (r.o?.withEvent ?? 0) >= 0.0001).length;
  const cards = Math.min(CARD_LIMIT, Math.max(Math.min(MIN_CARDS, ranked.length), atRisk));
  const href = (slug: string) => `/w/${encodeURIComponent(address)}?e=${slug}#positions`;
  const title = wallet.label ?? shortAddr(wallet.address);

  return (
    <div className={s.wrap}>
      {res.sample ? <DemoTour start={sp.tour === "1"} /> : null}
      <header className={`${s.head} rise`}>
        <div className="stack" style={{ "--gap": "6px" } as React.CSSProperties}>
          <span className="eyebrow">{res.sample ? "Demo book · sample numbers" : "Phoenix wallet"}</span>
          <h1 className={s.title}>
            <span className={wallet.label ? undefined : "num"}>{title}</span>
          </h1>
          {!wallet.label ? <p className={`num tiny faint ${s.full}`}>{wallet.address}</p> : null}
          {res.data.resolvedFrom ? (
            <p className="tiny muted">
              You pasted Phoenix trader account <span className="num">{shortAddr(res.data.resolvedFrom)}</span>; this is the wallet that owns it.{" "}
              <Link href={`/w/${wallet.address}`} className="link" prefetch={false}>
                Link to the owner
              </Link>
            </p>
          ) : null}
        </div>
        <div className={s.headActions}>
          {res.sample ? <TourButton /> : <RememberBook address={wallet.address} />}
          <ShareButton title={`${title} on Brace`} text="Liq odds for this week's prints" />
        </div>
        <p className={s.facts}>
          <span className="num">{fmtUsd(wallet.equity)}</span> equity · <span className="num">{wallet.positions.length}</span>{" "}
          {wallet.positions.length === 1 ? "position" : "positions"} ·{" "}
          {wallet.marginMode === "cross" ? "cross margin" : wallet.marginMode === "mixed" ? "cross and isolated" : "isolated margin"}
          {res.sample ? null : <> · updated {fmtAgo(wallet.fetchedAt, now)}</>}
        </p>
      </header>

      {wallet.positions.length === 0 ? (
        <EmptyBook />
      ) : (
        <>
          {selected ? (
            <div data-tour="next">
              <Headline x={selected} now={now} actionHref={headlineAction(selected, ranked, address)} />
            </div>
          ) : null}

          <section aria-labelledby="slate-h" className={s.block} data-tour="slate">
            <div className="section-head">
              <h2 id="slate-h" className="h2">
                Your book, print by print
              </h2>
              <Link href="/events" className="small link">
                All events
              </Link>
            </div>
            <div className="card card-pad">
              <RiskMatrix
                address={address}
                positions={wallet.positions}
                exposures={exposures}
                now={now}
                maxEvents={5}
                maxRows={12}
                caption="Each position against each upcoming release: modeled liq odds through it, against a quiet day"
              />
            </div>
          </section>

          {selected ? (
            <section id="positions" aria-labelledby="pos-h" className={s.block}>
              <div className="section-head">
                <h2 id="pos-h" className="h2">
                  Your positions through {selected.event.phrase}
                </h2>
                <ModeledBadge />
              </div>
              <nav className={s.tabs} aria-label="Choose event">
                {movers.map((x) => (
                  <Link
                    key={x.event.slug}
                    href={href(x.event.slug)}
                    className={s.tab}
                    aria-current={x.event.slug === selected.event.slug ? "page" : undefined}
                    scroll={false}
                  >
                    <span>{x.event.short}</span>
                    <span className="num tiny">{fmtProb(x.maxOdds)}</span>
                  </Link>
                ))}
              </nav>
              <div className={s.grid} data-tour="odds">
                {ranked.slice(0, cards).map(({ p, o }) => (
                  <PositionCard
                    key={p.id}
                    p={p}
                    event={selected.event}
                    odds={o}
                    neutralizeHref={neutralizeHref(address, p.id, selected.event.slug)}
                  />
                ))}
              </div>
              {ranked.length > cards ? (
                <RestOfBook rows={ranked.slice(cards)} ticketHref={(id) => neutralizeHref(address, id, selected.event.slug)} />
              ) : null}
            </section>
          ) : null}

          {selected ? (
            <section aria-labelledby="scn-h" className={s.block} data-tour="scenarios">
              <div className="section-head">
                <h2 id="scn-h" className="h2">
                  Scenarios: {selected.event.title}
                </h2>
                <Link href={`/e/${selected.event.slug}`} className="small link">
                  Event page
                </Link>
              </div>
              <div className="stack" style={{ "--gap": "10px" } as React.CSSProperties}>
                {ranked.slice(0, SCENARIO_LIMIT).map(({ p }, i) => (
                  <details key={p.id} className={`card ${s.scn}`} open={i === 0}>
                    <summary className={s.scnSum}>
                      <span className="row" style={{ "--gap": "8px" } as React.CSSProperties}>
                        <strong>{p.market}</strong>
                        <span className="side" data-side={p.side}>
                          {p.side}
                        </span>
                        <span className="num faint">{fmtLev(p.leverage)}</span>
                      </span>
                      <span className="num small muted">{fmtUsd(p.notional)} notional</span>
                    </summary>
                    <ScenarioTable position={p} event={selected.event} />
                  </details>
                ))}
                {ranked.length > SCENARIO_LIMIT ? (
                  <p className="tiny faint">Scenarios shown for the {SCENARIO_LIMIT} positions most at risk through this event.</p>
                ) : null}
              </div>
            </section>
          ) : null}
        </>
      )}

      {!res.sample ? (
        <section className={`card card-pad ${s.block}`} aria-label="Pre-event alerts">
          <AlertOptIn wallet={wallet.address} />
        </section>
      ) : null}

      <section className={`${s.block} ${s.another}`} aria-label="Check another wallet">
        <span className="eyebrow">Check another wallet</span>
        <AddressForm compact />
      </section>
    </div>
  );
}

const CARD_LIMIT = 6;
const MIN_CARDS = 3;
const SCENARIO_LIMIT = 3;

function RestOfBook({
  rows,
  ticketHref,
}: {
  rows: { p: Position; o?: PositionOdds }[];
  ticketHref: (positionId: string) => string | undefined;
}) {
  return (
    <div className={`card ${s.rest}`}>
      <div className="table-scroll">
        <table className="table" style={{ minWidth: 520 }}>
          <caption className={s.restCap}>{rows.length} more positions, lower risk through this event</caption>
          <thead>
            <tr>
              <th scope="col">Position</th>
              <th scope="col" className="r">
                Notional
              </th>
              <th scope="col" className="r">
                Liq at
              </th>
              <th scope="col" className="r">
                Liq odds vs quiet
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ p, o }) => {
              const href = ticketHref(p.id);
              return (
                <tr key={p.id}>
                  <th scope="row">
                    <span className="row" style={{ "--gap": "7px" } as React.CSSProperties}>
                      {href ? (
                        <Link href={href} prefetch={false} className="link" aria-label={`Neutralize ${p.market} ${p.side}`}>
                          <strong>{p.market}</strong>
                        </Link>
                      ) : (
                        <strong>{p.market}</strong>
                      )}
                      <span className="side" data-side={p.side}>
                        {p.side}
                      </span>
                      <span className="num faint">{fmtLev(p.leverage)}</span>
                      {p.marginMode === "cross" ? <span className="tiny faint">cross</span> : null}
                    </span>
                  </th>
                  <td className="r num">{fmtUsd(p.notional)}</td>
                  <td className="r num">{fmtLiqMove(p.side, p.liqDistance)}</td>
                  <td className="r">{o ? <OddsPair withEvent={o.withEvent} quiet={o.quiet} /> : <span className="faint">not moved</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The one sentence a trader should read: riskiest position, next event, vs quiet. */
/** The ticket for the position the headline names, when the event can plausibly liquidate it. */
function headlineAction(x: EventExposure, ranked: { p: Position; o?: PositionOdds }[], address: string): string | undefined {
  const top = x.odds[0];
  if (!top || top.withEvent < 0.01) return undefined;
  const hit = ranked.find(({ p }) => p.market === top.market && p.side === top.side);
  return hit ? neutralizeHref(address, hit.p.id, x.event.slug) : undefined;
}

function Headline({ x, now, actionHref }: { x: EventExposure; now: number; actionHref?: string }) {
  const top = x.odds[0];
  if (!top) return null;
  const mult = fmtMultiple(top.withEvent, top.quiet);
  const live = phaseOf(x.event, now) === "live";
  const tone = band(top.withEvent);
  const clear = top.withEvent < 0.0001;
  return (
    <section className={`card ${s.headline} rise rise-2`} data-tone={tone} aria-label="Next event">
      <div className={s.hlLeft}>
        <span className="eyebrow">
          {live ? "In the window now" : "Next up"} · {x.event.title}
        </span>
        {clear ? (
          <p className={s.hlText}>
            <strong>Nothing on this book is close.</strong> Even your most exposed position, the {top.market} {top.side}, has{" "}
            <OddsFigure p={top.withEvent} size="md" /> liq odds through {x.event.phrase}.
          </p>
        ) : (
          <p className={s.hlText}>
            Your <strong>{top.market} {top.side}</strong> has <OddsFigure p={top.withEvent} size="md" /> liq odds through {x.event.phrase}, against <span className="num">{fmtProb(top.quiet)}</span> in the same window on a quiet day{mult ? <> ({mult} the risk)</> : null}.
          </p>
        )}
      </div>
      <div className={s.hlRight}>
        <span className="tiny faint">
          {fmtDayEt(x.event.at)} · {fmtEt(x.event.at)}
        </span>
        <Countdown to={x.event.at} serverNow={now} className={`num ${s.hlCd}`} />
        <BandChip p={top.withEvent} />
        {actionHref ? (
          <Link href={actionHref} className={`btn btn-primary ${s.hlAction}`} prefetch={false}>
            Neutralize for {x.event.short}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function EmptyBook() {
  return (
    <section className={`card card-pad ${s.empty}`}>
      <h2 className="h2">No open Phoenix positions</h2>
      <p className="muted">
        This wallet has nothing on Phoenix right now, so no event can liquidate it. Brace reads the owner wallet; if you trade through an embedded
        wallet, paste the owner address instead.
      </p>
      <div className="row wrap">
        <Link href="/w/demo" className="btn btn-primary">
          See the demo book
        </Link>
        <Link href="/e/next" className="btn">
          Next event
        </Link>
      </div>
    </section>
  );
}

function WalletErrorState({ address, error }: { address: string; error: WalletError }) {
  const title =
    error.kind === "invalid-address" ? "That isn't a wallet address" : error.kind === "not-found" ? "No Phoenix account found" : "Couldn't load this wallet";
  return (
    <section className={`card card-pad ${s.empty}`} role="alert">
      <span className="eyebrow num">{shortAddr(address)}</span>
      <h1 className="h2">{title}</h1>
      <p className="muted">{error.message}</p>
      <div className="row wrap">
        {error.kind === "upstream" && error.retryable ? (
          <Link href={`/w/${encodeURIComponent(address)}`} className="btn btn-primary" prefetch={false}>
            Try again
          </Link>
        ) : null}
        <Link href="/w/demo" className="btn">
          Open the demo book
        </Link>
      </div>
      <AddressForm compact />
    </section>
  );
}

function WalletSkeleton() {
  return (
    <div className={s.wrap} aria-busy="true">
      <div className={s.head}>
        <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
          <span className="eyebrow">Phoenix wallet</span>
          <span className={s.skelTitle} />
        </div>
      </div>
      <div className={`card ${s.headline}`} style={{ minHeight: 110 }} />
      <SlateSkeleton rows={3} />
    </div>
  );
}
