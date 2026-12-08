"use client";

import Link from "next/link";
import { useDeferredValue, useId, useMemo, useState, useSyncExternalStore } from "react";
import { SOURCE_LABEL } from "@/lib/crowd/types";
import { computeLiqOdds } from "@/lib/odds/engine";
import { px, relTime } from "@/lib/terminal/format";
import { ticketIntent } from "@/lib/terminal/preview";
import { bandOf, roughDigits, roughLiqPrice } from "@/lib/terminal/risk";
import { useSlice } from "@/lib/terminal/store";
import { previewTicket } from "@/lib/terminal/ticket";
import type { LiqOdds, Side } from "@/lib/types";
import { BraceMark } from "../../_components/Brand";
import { Countdown } from "../../_components/Countdown";
import { SourceBadge } from "../../_components/SourceBadge";
import { fmtLev, fmtProb, fmtUsdCompact, plural } from "../../_lib/format";
import type { Deck, DeckEvent, DeckTouch } from "../_lib/deck";
import { ladderSteps, ptsOf, sameLev, times } from "../_lib/heat";
import { useTerminal } from "./context";
import { useNow } from "./useNow";
import d from "./deck.module.css";

const iso = (t: number) => new Date(t).toISOString();
const ET = "America/New_York";
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: ET, weekday: "short", month: "short", day: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: ET, hour: "numeric", minute: "2-digit" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: ET, year: "numeric", month: "2-digit", day: "2-digit" });

/** "Today 8:30 AM", "Wed, Dec 9 2:00 PM" (ET); date-only rows drop the clock. */
function when(e: Pick<DeckEvent, "at" | "timeKnown">, now: number): string {
  const day = dayKey.format(e.at) === dayKey.format(now) ? "Today" : dayFmt.format(e.at);
  return e.timeKnown ? `${day} ${timeFmt.format(e.at)}` : day;
}

/** Reference notional for the deck's hypothetical position: odds of an isolated position do not depend on its size inside the first tier. */
const REF_NOTIONAL = 10_000;

interface Priced {
  long: LiqOdds | null;
  short: LiqOdds | null;
}

/** An isolated position of `lev` on each side at the reference price, ready for the engine. */
function positionsAt(lev: number, ref: number, spec: Parameters<typeof previewTicket>[1], symbol: string) {
  const size = REF_NOTIONAL / ref;
  const at = (side: Side) =>
    previewTicket({ side, mode: "isolated", leverage: lev, orderType: "market", price: null, mark: ref, size, reduceOnly: false, postOnly: false }, spec, null, symbol).position;
  return { long: at("long"), short: at("short") };
}

// Collapsed state, per device. A store (not state) so the server render and hydration agree: expanded until the client reads it.
const KEY = "brace.deck.collapsed";
const deckListeners = new Set<() => void>();
const readCollapsed = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
function setCollapsed(v: boolean) {
  try {
    if (v) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the toggle still works for this page view */
  }
  for (const l of deckListeners) l();
}
const subscribeCollapsed = (l: () => void) => {
  deckListeners.add(l);
  return () => deckListeners.delete(l);
};

/**
 * Brace's layer over the Phoenix market, above the market strip: the events
 * that move this market in the next two weeks, what the prediction markets
 * price for each, and the odds the ticket's own position liquidates through
 * it. Odds are recomputed here, by the same engine as the ticket, whenever
 * the ticket's side or leverage changes (~0.15 ms per event and side).
 */
export function EventDeck({ deck }: { deck: Deck }) {
  const { spec, data, market } = useTerminal();
  const intent = useSlice(ticketIntent);
  const mine = intent && intent.symbol === deck.symbol ? intent : null;
  const side: Side = mine?.side ?? "long";
  const lev = useDeferredValue(Math.min(mine?.leverage ?? 10, spec.maxLeverage));
  const now = useNow(30_000, deck.now);
  // Odds are scale-free for an isolated position, so the deck prices at the page's seed mark and
  // never re-renders on a tick; the live mark is read only when the page had none.
  const live = useSlice(market.tick, (t) => (data.row.mark || !t.mark ? null : Number(t.mark.toPrecision(2))));
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const [selId, setSelId] = useState<string | null>(null);

  const ref = data.row.mark ?? live ?? 0;
  const priced = useMemo(() => {
    const out = new Map<string, Priced>();
    if (!(ref > 0)) return out;
    const { long, short } = positionsAt(lev, ref, spec, deck.symbol);
    for (const e of deck.events) {
      const opts = { assetClass: deck.assetClass, jumpSd: e.jumpSd };
      out.set(e.id, { long: long ? computeLiqOdds(long, e.def, opts) : null, short: short ? computeLiqOdds(short, e.def, opts) : null });
    }
    return out;
  }, [deck, lev, ref, spec]);

  const upcoming = deck.events.filter((e) => e.at > now - 60 * 60_000);
  const sel = upcoming.find((e) => e.id === selId) ?? upcoming[0] ?? null;
  const p = sel ? priced.get(sel.id) : undefined;
  const mineOdds = p?.[side] ?? null;

  // The selected event at every leverage step: where the odds cross 1%, 5%, 25%.
  const ladder = useMemo(() => {
    if (!sel || !(ref > 0)) return [];
    const opts = { assetClass: deck.assetClass, jumpSd: sel.jumpSd };
    return ladderSteps(spec.maxLeverage, lev).map((l) => {
      const { long, short } = positionsAt(l, ref, spec, deck.symbol);
      return { lev: l, long: long ? computeLiqOdds(long, sel.def, opts).withEvent : null, short: short ? computeLiqOdds(short, sel.def, opts).withEvent : null };
    });
  }, [sel, ref, spec, deck, lev]);

  if (collapsed) {
    return (
      <section className={d.deck} data-collapsed="" aria-label={`Brace event risk for ${deck.symbol}`}>
        <div className={d.slim}>
          <span className={d.brand}>
            <BraceMark size={14} /> Brace event risk
          </span>
          {sel ? (
            <Link href={sel.href} className={d.slimEvent}>
              Next: <strong>{sel.short}</strong> <span className={d.dim}>{relTime(sel.at, now)}</span>
              {mineOdds ? (
                <span className={d.pill} data-band={bandOf(mineOdds.withEvent)}>
                  {fmtLev(lev)} {side} {fmtProb(mineOdds.withEvent)}
                </span>
              ) : null}
              {sel.crowd ? (
                <span className={d.dim}>
                  {" "}
                  · Crowd: {sel.crowd.headline} (<SourceBadge source={sel.crowd.source} label={SOURCE_LABEL[sel.crowd.source]} />)
                </span>
              ) : null}
            </Link>
          ) : (
            <span className={d.dim}>No scheduled event moves {deck.symbol} in the next 14 days</span>
          )}
          <button type="button" className={`${d.toggle} press`} onClick={() => setCollapsed(false)} aria-expanded="false">
            Show events
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className={d.deck} aria-label={`Brace event risk for ${deck.symbol}`}>
      <div className={d.bar}>
        <span className={d.brand}>
          <BraceMark size={14} /> Brace event risk
        </span>
        <span className={d.barSub}>
          {upcoming.length ? `${upcoming.length} ${upcoming.length === 1 ? "event moves" : "events move"} ${deck.symbol} in the next 14 days` : `Nothing scheduled moves ${deck.symbol} in the next 14 days`}
          <span className={d.dim}>
            {" "}
            · odds for a new {fmtLev(lev)} {side}, isolated{mine ? ", from your ticket" : ""}
          </span>
        </span>
        <nav className={d.barLinks} aria-label="Event risk links">
          <Link href="/events">Calendar</Link>
          <Link href="/predictions">Prediction markets</Link>
          <Link href="/calibration">Accuracy</Link>
          <button type="button" className={`${d.toggle} press`} onClick={() => setCollapsed(true)} aria-expanded="true">
            Hide
          </button>
        </nav>
      </div>

      <div className={d.body}>
        {sel ? (
          <EventCard key={`ev:${sel.id}`} swap={selId !== null} e={sel} p={p} side={side} lev={lev} ladder={ladder} symbol={deck.symbol} oiUsd={data.row.oiUsd} now={now} isNext={sel === upcoming[0]} />
        ) : (
          <QuietCard symbol={deck.symbol} />
        )}
        <CrowdCard key={`cr:${sel?.id ?? ""}`} swap={selId !== null} deck={deck} e={sel} side={side} lev={lev} p={p} now={now} />
        <ListCard deck={deck} events={upcoming} priced={priced} side={side} lev={lev} sel={sel} onSelect={setSelId} oiUsd={data.row.oiUsd} now={now} />
      </div>
    </section>
  );
}

/** Dollars, compact; a plain "$0" for nothing rather than "$0.00". */
const usdOrZero = (v: number) => (v > 0 ? fmtUsdCompact(v) : "$0");

const IMPACT_WORD: Record<DeckEvent["impact"], string> = { high: "High impact", medium: "Medium impact", low: "Low impact" };

function Impact({ level }: { level: DeckEvent["impact"] }) {
  return (
    <span className={d.impact} data-level={level} role="img" aria-label={IMPACT_WORD[level]}>
      <i />
      <i />
      <i />
    </span>
  );
}

type Ladder = { lev: number; long: number | null; short: number | null }[];

const BANDS = [
  { band: "calm", label: "<1%" },
  { band: "watch", label: "1–5%" },
  { band: "danger", label: "5–25%" },
  { band: "critical", label: "25%+" },
] as const;

function EventCard({
  swap,
  e,
  p,
  side,
  lev,
  ladder,
  symbol,
  oiUsd,
  now,
  isNext,
}: {
  /** The reader picked this event: it eases in (app/motion.css .swap). Never on first paint. */
  swap: boolean;
  e: DeckEvent;
  p: Priced | undefined;
  side: Side;
  lev: number;
  ladder: Ladder;
  symbol: string;
  oiUsd: number;
  now: number;
  isNext: boolean;
}) {
  const long = p?.long ?? null;
  const short = p?.short ?? null;
  const mine = side === "long" ? long : short;
  const live = e.at <= now;
  const safe = side === "long" ? e.safe.long : e.safe.short;
  const jump = `±${(e.jumpSd * 100).toFixed(e.jumpSd < 0.01 ? 2 : 1)}%`;
  // A hidden terminal for another market can stay mounted after navigation; ids must not collide.
  const titleId = useId();
  return (
    <article className={`${d.card} ${d.eventCard}${swap ? " swap" : ""}`} data-band={mine ? bandOf(mine.withEvent) : "calm"} aria-labelledby={titleId}>
      <div className={d.kicker}>
        <Impact level={e.impact} />
        <span className={d.kickerMain}>{isNext ? "Next event" : "Selected event"}</span>
        <span className={d.kickerSub}>{e.category}</span>
        <span className={d.kickActions}>
          <Link href={`/alerts?e=${encodeURIComponent(e.def.id)}`} className={`${d.ghost} press`}>
            Alert me
          </Link>
          <Link href={e.href} className={`${d.cta} press`}>
            Event page →
          </Link>
        </span>
      </div>
      <div className={d.titleRow}>
        <div className={d.titleMain}>
          <h2 id={titleId} className={d.evTitle}>
            <Link href={e.href}>{e.title}</Link>
          </h2>
          <span className={d.when}>
            {when(e, now)}
            {e.timeKnown ? " ET" : ""} · {IMPACT_WORD[e.impact].toLowerCase()} ·{" "}
            <a href={e.source.url} target="_blank" rel="noreferrer" className={d.src} title={`Source: ${e.source.name}`}>
              <SourceBadge source={e.source.name} /> ↗
            </a>
          </span>
        </div>
        <div className={d.clock}>
          {live ? <span className={d.live}>Window open</span> : <Countdown to={iso(e.at)} serverNow={now} className={`num ${d.countdown}`} />}
          <span className={d.clockLabel}>{live ? "Release hour" : "until release"}</span>
        </div>
      </div>

      <dl className={d.stats}>
        <div>
          <dt>Typical {symbol} move</dt>
          <dd>{jump}</dd>
        </div>
        <div>
          <dt>Liq odds at {fmtLev(lev)}</dt>
          <dd>
            <span className={d.side} data-band={long ? bandOf(long.withEvent) : "calm"} data-mine={side === "long" ? "" : undefined}>
              L {long ? fmtProb(long.withEvent) : "—"}
            </span>
            <span className={d.side} data-band={short ? bandOf(short.withEvent) : "calm"} data-mine={side === "short" ? "" : undefined}>
              S {short ? fmtProb(short.withEvent) : "—"}
            </span>
          </dd>
        </div>
        <div>
          <dt>Same hour, no event</dt>
          <dd>{mine ? fmtProb(mine.quiet) : "—"}</dd>
        </div>
        <div>
          <dt>Under 1% up to</dt>
          <dd>
            {fmtLev(e.safe.long)} L · {fmtLev(e.safe.short)} S
          </dd>
        </div>
      </dl>

      {ladder.length ? (
        <div className={d.heat}>
          <div className={d.heatHead}>
            <span>Liq odds through {e.short}, isolated</span>
            <span className={d.legend} aria-hidden="true">
              {BANDS.map((b) => (
                <span key={b.band} data-band={b.band}>
                  {b.label}
                </span>
              ))}
            </span>
          </div>
          <table className={d.heatTable} aria-label={`Liq odds through ${e.short} by leverage, isolated`}>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Side</span>
                </th>
                {ladder.map((r) => (
                  <th key={r.lev} scope="col" data-mine={sameLev(r.lev, lev) ? "" : undefined}>
                    {fmtLev(r.lev)}
                    {sameLev(r.lev, lev) ? <span className="sr-only"> (your ticket)</span> : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(["long", "short"] as const).map((sd) => (
                <tr key={sd} data-mine={sd === side ? "" : undefined}>
                  <th scope="row">{sd === "long" ? "Long" : "Short"}</th>
                  {ladder.map((r) => {
                    const v = r[sd];
                    return (
                      <td key={r.lev} data-band={v === null ? "calm" : bandOf(v)} data-col={sameLev(r.lev, lev) ? "" : undefined} data-cell={sameLev(r.lev, lev) && sd === side ? "" : undefined}>
                        {v === null ? "—" : fmtProb(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className={d.means}>
        <h3 className={d.meansHead}>What this means</h3>
        <ul>
          <li>
            <b>Your {fmtLev(lev)} {side}</b>
            <span>
              {mine ? (
                <>
                  liquidates on a <strong>{(mine.distance * 100).toFixed(1)}%</strong> {side === "long" ? "drop" : "rise"}
                  {e.jumpSd > 0 ? (
                    <>
                      , <strong>{times(mine.distance / e.jumpSd)}</strong> {e.short}&apos;s typical {jump} {symbol} move
                    </>
                  ) : null}
                  ;{" "}
                </>
              ) : null}
              {safe >= 1 ? (lev <= safe + 0.05 ? <>inside the {fmtLev(safe)} line for under 1% odds.</> : <>above the {fmtLev(safe)} line for under 1% odds.</>) : <>no leverage keeps odds under 1%.</>}
            </span>
          </li>
          {e.consensus || e.prior || e.note ? (
            <li data-k="expected">
              <b>Expected</b>
              <span>
                {e.consensus ? (
                  <>
                    consensus <strong>{e.consensus}</strong>
                    {e.prior ? <>, prior {e.prior}</> : null}.
                  </>
                ) : e.prior ? (
                  <>prior {e.prior}.</>
                ) : (
                  e.note
                )}
              </span>
            </li>
          ) : null}
          {e.venue ? (
            <li data-k="venue">
              <b>On Phoenix</b>
              <span>
                <strong>{usdOrZero(e.venue.oiUsd)}</strong> of {symbol} open interest rides in ({plural(e.venue.positions, "position")}),{" "}
                {e.venue.atRiskUsd > 0 ? (
                  <>
                    <strong>{usdOrZero(e.venue.atRiskUsd)}</strong> of it
                  </>
                ) : (
                  "none of it"
                )}{" "}
                over {fmtProb(e.venue.threshold)} liq odds.
              </span>
            </li>
          ) : oiUsd > 0 ? (
            <li data-k="venue">
              <b>On Phoenix</b>
              <span>
                <strong>{usdOrZero(oiUsd)}</strong> of {symbol} open interest rides in.
              </span>
            </li>
          ) : null}
        </ul>
      </div>
    </article>
  );
}

function QuietCard({ symbol }: { symbol: string }) {
  return (
    <article className={`${d.card} ${d.eventCard}`}>
      <div className={d.kicker}>
        <span className={d.kickerMain}>Next event</span>
      </div>
      <h2 className={d.evTitle}>A quiet two weeks for {symbol}</h2>
      <p className={d.note}>
        No central bank, print, earnings call or unlock on the calendar moves {symbol} in the next 14 days, so liq odds come from ordinary volatility alone. The ticket
        still shows your liquidation price.
      </p>
      <div className={d.actions}>
        <Link href="/events" className={`${d.cta} press`}>
          Full calendar →
        </Link>
      </div>
    </article>
  );
}

/** The crowd's lead over the last week: a thin line, no axes (the 24 h chip carries the number). */
function Spark({ points, up, w = 84, h = 26, className }: { points: number[]; up: boolean; w?: number; h?: number; className?: string }) {
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || 1;
  const xy = points.map((v, i) => `${((i / (points.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)}`).join(" ");
  return (
    <svg className={className ?? d.spark} data-dir={up ? "up" : "down"} viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true" preserveAspectRatio="none">
      <polygon points={`0,${h} ${xy} ${w},${h}`} />
      <polyline points={xy} />
    </svg>
  );
}

function CrowdCard({ swap, deck, e, side, lev, p, now }: { swap: boolean; deck: Deck; e: DeckEvent | null; side: Side; lev: number; p: Priced | undefined; now: number }) {
  const c = e?.crowd ?? null;
  const t = deck.touch;
  const lead = c ? (c.outcomes.find((o) => o.label === c.lead) ?? c.outcomes[0] ?? null) : null;
  const rest = c && lead ? c.outcomes.filter((o) => o !== lead).slice(0, t ? 2 : 3) : [];
  const chg = c?.change24h ?? null;
  return (
    <article className={`${d.card} ${d.crowdCard}${swap ? " swap" : ""}`} aria-label="What the prediction markets price">
      <header className={d.cardHead}>
        <h3>{e?.world ? "Priced on World" : "What the crowd expects"}</h3>
        {c && !e?.world ? (
          <span className={d.venue}>
            <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} />
            {c.stale ? <span className={d.stale}> · last price</span> : null}
            {c.volumeUsd ? <span className={d.dim}> · {fmtUsdCompact(c.volumeUsd)} traded</span> : null}
          </span>
        ) : null}
      </header>
      {e?.world ? <WorldRow w={e.world} href={`${e.href}#world`} /> : null}
      {e?.world && c && lead ? (
        // World already shows this question as the tradeable venue: the odds data is one line under it, not a second full card.
        <div className={d.others} data-testid="deck-crowd-line">
          <span className={d.othersLabel}>Odds data</span>
          <a href={c.url} target="_blank" rel="noreferrer" className={`${d.venueChip} press`} title={c.title}>
            <SourceBadge source={c.source} logoOnly label={SOURCE_LABEL[c.source]} />
            <span>
              {lead.label} <b className="num">{fmtProb(lead.prob)}</b>
            </span>
          </a>
          {chg !== null ? (
            <span className={d.chg} data-dir={chg > 0.0005 ? "up" : chg < -0.0005 ? "down" : "flat"} title={`${c.lead}: change over the last 24 hours`}>
              {ptsOf(chg)} <span>24h</span>
            </span>
          ) : null}
          {c.others.map((v) => (
            <a key={v.source} href={v.url} target="_blank" rel="noreferrer" className={`${d.venueChip} press`}>
              <SourceBadge source={v.source} logoOnly label={SOURCE_LABEL[v.source]} />
              <span>{v.headline}</span>
            </a>
          ))}
        </div>
      ) : c && lead ? (
        <>
          <div className={d.lead}>
            <span className={d.leadProb}>{fmtProb(lead.prob)}</span>
            <span className={d.leadText}>
              <span className={d.leadLabel}>{lead.label}</span>
              <span className={d.leadQ} title={c.title}>
                {c.title}
              </span>
            </span>
            {chg !== null || c.spark ? (
              <span className={d.leadMove}>
                {c.spark ? <Spark points={c.spark} up={(chg ?? 0) >= 0} /> : null}
                {chg !== null ? (
                  <span className={d.chg} data-dir={chg > 0.0005 ? "up" : chg < -0.0005 ? "down" : "flat"} title={`${c.lead}: change over the last 24 hours`}>
                    {ptsOf(chg)} <span>24h</span>
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
          <span className={`${d.track} ${d.leadTrack}`} aria-hidden="true">
            <span className={`fill ${d.barFill}`} style={{ width: `${Math.max(2, lead.prob * 100)}%` }} />
          </span>
          {rest.length ? (
            <ul className={d.bars} aria-label={`${c.title}: other outcomes`}>
              {rest.map((o) => (
                <li key={o.label}>
                  <span className={d.barLabel}>{o.label}</span>
                  <span className={d.barProb}>{fmtProb(o.prob)}</span>
                  <span className={d.track} aria-hidden="true">
                    <span className={`fill ${d.barFill}`} style={{ width: `${Math.max(1.5, o.prob * 100)}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {!t && c.spark ? (
            // No price-target ladder for this market: the lead's week fills the card, real prices only.
            <figure className={d.week}>
              <figcaption>
                <span>
                  {c.lead} · last 7 days
                </span>
                <span className={d.dim}>
                  {c.closesAt ? `closes ${dayFmt.format(c.closesAt)}` : ""}
                  {c.closesAt && c.volumeUsd ? " · " : ""}
                  {c.volumeUsd ? `${fmtUsdCompact(c.volumeUsd)} traded` : ""}
                </span>
              </figcaption>
              <Spark points={c.spark} up={(chg ?? 0) >= 0} w={300} h={64} className={`${d.spark} ${d.weekChart}`} />
            </figure>
          ) : null}
          {c.others.length ? (
            <div className={d.others}>
              <span className={d.othersLabel}>Also priced</span>
              {c.others.map((v) => (
                <a key={v.source} href={v.url} target="_blank" rel="noreferrer" className={`${d.venueChip} press`}>
                  <SourceBadge source={v.source} logoOnly label={SOURCE_LABEL[v.source]} />
                  <span>{v.headline}</span>
                </a>
              ))}
            </div>
          ) : null}
        </>
      ) : !t ? (
        <div className={d.emptyCrowd}>
          <p className={d.empty}>
            {e ? `No prediction market prices ${e.short} yet.` : "Nothing to price this fortnight."} Brace&apos;s odds are modeled from how {deck.symbol} moved through
            past releases.
          </p>
          <Link href="/predictions" className={`${d.ghost} press`}>
            Every live question →
          </Link>
        </div>
      ) : null}
      {t ? <TouchLadder symbol={deck.symbol} t={t} side={side} lev={lev} distance={p?.[side]?.distance ?? null} /> : null}
      <footer className={d.cardFoot}>
        {c ? (
          <a href={c.url} target="_blank" rel="noreferrer">
            Odds data from <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} /> ↗
          </a>
        ) : t ? (
          <a href={t.url} target="_blank" rel="noreferrer">
            Odds data from <SourceBadge source={t.source} label={SOURCE_LABEL[t.source]} /> ↗
          </a>
        ) : (
          <span />
        )}
        <Link href="/predictions">All prediction markets →</Link>
      </footer>
      {deck.crowdAt === null ? <p className={d.dim}>The prediction venues did not answer; odds above are Brace&apos;s model only.</p> : null}
      {c && c.closesAt && c.closesAt < now ? <p className={d.dim}>This question has closed and is resolving.</p> : null}
    </article>
  );
}

/**
 * World's own market on the event, first: the one crowd price the trader can
 * also trade (a long through the Fed can buy the hawkish bracket as a hedge on
 * the event page). The odds data below it is read only.
 */
function WorldRow({ w, href }: { w: NonNullable<DeckEvent["world"]>; href: string }) {
  return (
    <div className={d.world} data-testid="deck-world">
      <div className={d.worldHead}>
        <SourceBadge source="world" label="World" />
        <span className={d.dim}>tradeable · settles on Solana</span>
        <Link href={href} className={d.worldGo}>
          Hedge on World →
        </Link>
      </div>
      <ul className={d.worldOuts} aria-label={`${w.title} on World`}>
        {w.outcomes.map((o, i) => (
          <li key={o.label} data-lead={i === 0 ? "" : undefined}>
            <span>{o.label}</span>
            <span className="num">{fmtProb(o.prob)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The crowd's price targets for the underlying, with the deck position's liquidation price at the
 * live mark. The only part of the deck that follows the mark.
 */
function TouchLadder({ symbol, t, side, lev, distance }: { symbol: string; t: DeckTouch; side: Side; lev: number; distance: number | null }) {
  const { market } = useTerminal();
  // The liquidation price at the live mark, rounded to three significant digits: the note says
  // "near", so it re-renders when that rounded price changes, not on every tick, and it agrees
  // with the ticket's exact price to that rounding.
  const liq = useSlice(market.tick, (x) => roughLiqPrice(x.mark, distance, side));
  // The crowd's nearest level on that side.
  const near = liq ? [...t.levels].filter((l) => l.direction === (side === "long" ? "down" : "up")).sort((a, b) => Math.abs(a.strike - liq) - Math.abs(b.strike - liq))[0] : null;
  const strike = (k: number) => px(k, k >= 1000 ? 0 : 2);
  return (
    <div className={d.touch}>
      <p className={d.touchHead}>
        <span>{t.title}</span>
        <span className={d.dim}>
          <SourceBadge source={t.source} logoOnly label={SOURCE_LABEL[t.source]} /> chance it touches first
        </span>
      </p>
      <ul className={d.levels}>
        {t.levels.map((l) => (
          <li key={`${l.direction}${l.strike}`} data-dir={l.direction} data-near={near === l ? "" : undefined} title={near === l ? `Nearest the crowd gets to your liquidation price` : undefined}>
            <span className={d.lvTop}>
              <span className={d.lvStrike}>
                {l.direction === "up" ? "↑" : "↓"} {strike(l.strike)}
              </span>
              <b>{fmtProb(l.prob)}</b>
            </span>
            <span className={d.lvTrack} aria-hidden="true">
              <span className={`fill ${d.barFill}`} style={{ width: `${Math.max(3, l.prob * 100)}%` }} />
            </span>
          </li>
        ))}
      </ul>
      {liq && near ? (
        <p className={d.touchNote}>
          Your {fmtLev(lev)} {side} liquidates near <strong>{px(liq, roughDigits(liq))}</strong>. The crowd gives {symbol} {near.direction === "up" ? "rising to" : "falling to"}{" "}
          {strike(near.strike)} <strong>{fmtProb(near.prob)}</strong>
          {t.closesAt ? ` by ${dayFmt.format(t.closesAt)}` : ""}.
        </p>
      ) : null}
    </div>
  );
}

function ListCard({
  deck,
  events,
  priced,
  side,
  lev,
  sel,
  onSelect,
  oiUsd,
  now,
}: {
  deck: Deck;
  events: DeckEvent[];
  priced: Map<string, Priced>;
  side: Side;
  lev: number;
  sel: DeckEvent | null;
  onSelect: (id: string) => void;
  oiUsd: number;
  now: number;
}) {
  const high = events.filter((e) => e.impact === "high").length;
  let worst: { e: DeckEvent; p: number } | null = null;
  for (const e of events) {
    const o = priced.get(e.id)?.[side]?.withEvent;
    if (o !== undefined && (!worst || o > worst.p)) worst = { e, p: o };
  }
  const v = sel?.venue ?? null;
  return (
    <article className={`${d.card} ${d.listCard}`} aria-label={`Events that move ${deck.symbol}`}>
      <header className={d.cardHead}>
        <h3>Next 14 days for {deck.symbol}</h3>
        <Link href="/events" className={d.headLink}>
          All events →
        </Link>
      </header>
      {events.length ? (
        <>
          <div className={d.listCols} aria-hidden="true">
            <span>Event</span>
            <span>In</span>
            <span>
              {fmtLev(lev)} {side === "long" ? "L" : "S"}
            </span>
          </div>
          <ol className={d.list}>
            {events.map((e) => {
              const o = priced.get(e.id)?.[side] ?? null;
              return (
                <li key={e.id}>
                  <button type="button" className={`${d.row} press`} aria-pressed={sel?.id === e.id} onClick={() => onSelect(e.id)} title={e.title}>
                    <Impact level={e.impact} />
                    <span className={d.rowMain}>
                      <span className={d.rowTitle}>{e.short}</span>
                      <span className={d.rowSub}>
                        {when(e, now)}
                        {e.crowd ? ` · ${e.crowd.headline}` : ""}
                      </span>
                    </span>
                    <span className={d.rowRel}>{e.at <= now ? "live" : relTime(e.at, now).replace(/^in /, "")}</span>
                    <span className={d.pill} data-band={o ? bandOf(o.withEvent) : "calm"} title={`Liq odds through it for a ${fmtLev(lev)} ${side}`}>
                      {o ? fmtProb(o.withEvent) : "—"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p className={d.empty}>
          Nothing on the calendar moves {deck.symbol} before {dayFmt.format(now + 14 * 86_400_000)}. <Link href="/events">See every event →</Link>
        </p>
      )}
      <dl className={d.listFoot}>
        <div>
          <dt>High impact</dt>
          <dd>{high}</dd>
        </div>
        <div>
          <dt>Riskiest</dt>
          <dd>
            {worst ? worst.p < 0.01 ? <span data-band="calm">All under 1%</span> : <span data-band={bandOf(worst.p)}>{worst.e.short}</span> : "—"}
          </dd>
        </div>
        <div>
          <dt>{v ? `At risk into ${sel!.short}` : `${deck.symbol} open interest`}</dt>
          <dd title={v ? `Phoenix open interest in ${deck.symbol} over ${fmtProb(v.threshold)} liq odds through it, of ${fmtUsdCompact(v.oiUsd)}` : undefined}>
            {v ? (
              <>
                {usdOrZero(v.atRiskUsd)}
                <span className={d.dim}> of {usdOrZero(v.oiUsd)}</span>
              </>
            ) : oiUsd > 0 ? (
              usdOrZero(oiUsd)
            ) : (
              "—"
            )}
          </dd>
        </div>
      </dl>
    </article>
  );
}
