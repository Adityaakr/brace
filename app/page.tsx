import Link from "next/link";
import { Suspense } from "react";
import { AddressForm } from "./_components/address-form";
import { Countdown } from "./_components/Countdown";
import { ModeledBadge, OddsCompare, OddsFigure } from "./_components/Odds";
import { LiqRuler } from "./_components/Position";
import { Slate, SlateSkeleton } from "./_components/Slate";
import { demoView, getBoard, getUpcoming } from "./_lib/data";
import { requestNow } from "./_lib/time";
import { fmtDayEt, fmtEt, fmtIst, fmtPct, fmtUsdCompact } from "./_lib/format";
import s from "./page.module.css";

export default function Home() {
  return (
    <>
      <section className={s.hero}>
        <div className={`page ${s.heroGrid}`}>
          <div className={`stack ${s.heroCopy}`} style={{ "--gap": "22px" } as React.CSSProperties}>
            <Suspense fallback={<NextPill />}>
              <NextEventPill />
            </Suspense>
            <h1 className={s.h1}>
              <span className="sr-only">Brace: </span>
              Know the odds the print <em>liquidates</em> you.
            </h1>
            <p className={s.lede}>
              The jobs report, the Fed and CPI move leveraged perps in minutes. Brace puts every scheduled event on one slate and shows the modeled
              odds each one liquidates each of your Phoenix positions, next to the same window on a quiet day.
            </p>
            <AddressForm />
          </div>
          <HookCard />
        </div>
      </section>

      <section className={`page section ${s.slateSection}`} aria-labelledby="slate-h">
        <div className="section-head">
          <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
            <span className="eyebrow">This week&apos;s slate</span>
            <h2 id="slate-h" className="h2">
              Scheduled moments that move your book
            </h2>
          </div>
          <Link href="/calibration" className="small link">
            Track record
          </Link>
        </div>
        <Suspense fallback={null}>
          <BoardStrip />
        </Suspense>
        <Suspense fallback={<SlateSkeleton rows={3} />}>
          <UpcomingSlate />
        </Suspense>
      </section>

      <section className="page section" aria-labelledby="how-h">
        <div className="section-head">
          <div className="stack" style={{ "--gap": "4px" } as React.CSSProperties}>
            <span className="eyebrow">How it works</span>
            <h2 id="how-h" className="h2">
              One number, honestly built
            </h2>
          </div>
        </div>
        <ol className={s.steps}>
          <li className="card card-pad">
            <span className={s.stepNum}>01</span>
            <h3>Paste any wallet</h3>
            <p className="muted small">
              Brace reads the wallet&apos;s Phoenix positions from the public API: size, collateral, margin mode and the market&apos;s leverage tiers.
              No connection, no signature.
            </p>
          </li>
          <li className="card card-pad">
            <span className={s.stepNum}>02</span>
            <h3>See liq odds per event</h3>
            <p className="muted small">
              For each release, the chance price <strong>touches</strong> your liquidation level in the 90 minutes around it, against the same
              window on a quiet day. Every input is one tap away.
            </p>
          </li>
          <li className="card card-pad">
            <span className={s.stepNum}>03</span>
            <h3>Check the receipt</h3>
            <p className="muted small">
              Before each print Brace snapshots its quotes; after, it publishes how far price moved and which levels were touched. The calibration
              record is public.
            </p>
          </li>
        </ol>
      </section>
    </>
  );
}

function NextPill({ children }: { children?: React.ReactNode }) {
  return (
    <span className={s.pill}>
      <span className="live-dot" aria-hidden="true" />
      {children ?? <span className="faint">Loading the slate…</span>}
    </span>
  );
}

async function NextEventPill() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return <NextPill>Game day for your whole book</NextPill>;
  return (
    <NextPill>
      <Link href={`/e/${next.slug}`} className={s.pillLink}>
        <span>{next.title}</span>
        <span className="faint">in</span>
        <Countdown to={next.at} serverNow={now} className="num" />
      </Link>
    </NextPill>
  );
}

/**
 * The public board for the next print, from the latest lib/receipts
 * snapshot. Renders only real snapshots: the landing page never shows sample
 * numbers.
 */
async function BoardStrip() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return null;
  const board = await getBoard(next.slug);
  if (!board || board.sample || !board.data.notional) return null;
  const b = board.data;
  if (!b.notionalAbove25) {
    return (
      <Link href={`/e/${next.slug}`} className={`card ${s.board}`} data-calm="">
        <span className={`num ${s.boardNum}`} data-band-text="calm">
          {fmtUsdCompact(b.notional)}
        </span>
        <span className={s.boardText}>
          of Phoenix open interest is tracked into {next.phrase}, and <strong>none of it carries liq odds above 25%</strong>
          {b.expectedLiquidations !== undefined ? (
            <span className="faint"> · the model expects {b.expectedLiquidations.toFixed(1)} liquidations across {b.wallets} wallets</span>
          ) : null}
        </span>
        <span className={`small ${s.boardCta}`}>See the board ›</span>
      </Link>
    );
  }
  return (
    <Link href={`/e/${next.slug}`} className={`card ${s.board}`}>
      <span className={`num ${s.boardNum}`} data-band-text="critical">
        {fmtUsdCompact(b.notionalAbove25)}
      </span>
      <span className={s.boardText}>
        of Phoenix open interest carries <strong>liq odds above 25%</strong> into {next.phrase}
        <span className="faint">
          {" "}
          · {fmtPct(b.notionalAbove25 / b.notional, 0)} of {fmtUsdCompact(b.notional)} across {b.wallets} wallets
        </span>
      </span>
      <span className={`small ${s.boardCta}`}>See the board ›</span>
    </Link>
  );
}

async function UpcomingSlate() {
  const now = await requestNow();
  const events = await getUpcoming(now);
  if (!events.length) return <p className="muted">No scheduled events in the next two weeks.</p>;
  return <Slate events={events} now={now} hrefFor={(e) => `/e/${e.slug}`} />;
}

/** The hook, rendered from the demo book so it is always in sync with the model labels. */
function HookCard() {
  const { wallet, exposures } = demoView();
  const x = exposures[0]!;
  const event = x.event;
  const p = wallet.positions.find((q) => q.market === "SOL") ?? wallet.positions[0]!;
  const o = x.odds.find((q) => q.market === p.market && q.side === p.side) ?? x.odds[0]!;
  return (
    <aside className={`card ${s.hook} rise rise-2`} aria-label="Example">
      <div className={s.hookTop}>
        <span className="eyebrow">Example · demo wallet</span>
        <ModeledBadge />
      </div>
      <p className={s.hookLine}>
        <strong>{p.market} {p.side} at {Math.round(p.leverage)}x</strong> through {event.phrase}, {fmtDayEt(event.at)} {fmtEt(event.at)}{" "}
        <span className="faint">({fmtIst(event.at)})</span>
      </p>
      <div className={s.hookFigure}>
        <OddsFigure p={o.withEvent} size="xl" label="liq odds through the event" />
        <span className={s.hookCaption}>liq odds in the 90-minute window</span>
      </div>
      <OddsCompare withEvent={o.withEvent} quiet={o.quiet} eventLabel={event.phrase.replace(/^the /, "")} />
      <LiqRuler position={p} jumpSd={event.jumpSd[p.market] ?? 0.018} outcomes={[]} />
      <Link href="/w/demo" className={`btn ${s.hookBtn}`}>
        Open the demo book
      </Link>
    </aside>
  );
}
