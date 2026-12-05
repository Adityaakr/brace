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
import { fmtLev, fmtProb, fmtUsdCompact } from "../../_lib/format";
import type { Deck, DeckEvent, DeckTouch } from "../_lib/deck";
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

/** Leverage steps for the ladder under the selected event, capped at the market's max. */
function ladderSteps(max: number): number[] {
  const out = [2, 5, 10, 20, 50].filter((l) => l < max);
  return [...out.slice(-4), max];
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
    return ladderSteps(spec.maxLeverage).map((l) => {
      const { long, short } = positionsAt(l, ref, spec, deck.symbol);
      return { lev: l, long: long ? computeLiqOdds(long, sel.def, opts).withEvent : null, short: short ? computeLiqOdds(short, sel.def, opts).withEvent : null };
    });
  }, [sel, ref, spec, deck]);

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
          <button type="button" className={d.toggle} onClick={() => setCollapsed(false)} aria-expanded="false">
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
          <button type="button" className={d.toggle} onClick={() => setCollapsed(true)} aria-expanded="true">
            Hide
          </button>
        </nav>
      </div>

      <div className={d.body}>
        {sel ? <EventCard e={sel} p={p} side={side} lev={lev} ladder={ladder} symbol={deck.symbol} now={now} isNext={sel === upcoming[0]} /> : <QuietCard symbol={deck.symbol} />}
        <CrowdCard deck={deck} e={sel} side={side} lev={lev} p={p} now={now} />
        <ListCard deck={deck} events={upcoming} priced={priced} side={side} sel={sel} onSelect={setSelId} now={now} />
      </div>
    </section>
  );
}

function Impact({ level }: { level: DeckEvent["impact"] }) {
  return (
    <span className={d.impact} data-level={level} role="img" aria-label={`${level} impact`}>
      <i />
      <i />
      <i />
    </span>
  );
}

type Ladder = { lev: number; long: number | null; short: number | null }[];

function EventCard({
  e,
  p,
  side,
  lev,
  ladder,
  symbol,
  now,
  isNext,
}: {
  e: DeckEvent;
  p: Priced | undefined;
  side: Side;
  lev: number;
  ladder: Ladder;
  symbol: string;
  now: number;
  isNext: boolean;
}) {
  const long = p?.long ?? null;
  const short = p?.short ?? null;
  const mine = side === "long" ? long : short;
  const live = e.at <= now;
  // A hidden terminal for another market can stay mounted after navigation; ids must not collide.
  const titleId = useId();
  return (
    <article className={`${d.card} ${d.eventCard}`} data-band={mine ? bandOf(mine.withEvent) : "calm"} aria-labelledby={titleId}>
      <div className={d.kicker}>
        <Impact level={e.impact} />
        <span>{isNext ? "Next event" : "Selected event"}</span>
        <span className={d.dim}>· {e.category}</span>
      </div>
      <div className={d.titleRow}>
        <h2 id={titleId} className={d.evTitle}>
          <Link href={e.href}>{e.title}</Link>
        </h2>
        <div className={d.clock}>
          <span className={d.clockLabel}>{live ? "Window open" : when(e, now)}</span>
          {live ? <span className={d.live}>Live</span> : <Countdown to={iso(e.at)} serverNow={now} className={`num ${d.countdown}`} />}
        </div>
      </div>
      <dl className={d.stats}>
        <div>
          <dt>Typical {symbol} move</dt>
          <dd>±{(e.jumpSd * 100).toFixed(e.jumpSd < 0.01 ? 2 : 1)}%</dd>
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
        <table className={d.ladderTable} aria-label={`Liq odds through ${e.short} by leverage, isolated`}>
          <thead>
            <tr>
              <th scope="col">Leverage</th>
              {ladder.map((r) => (
                <th key={r.lev} scope="col" data-mine={Math.round(r.lev) === Math.round(lev) ? "" : undefined}>
                  {fmtLev(r.lev)}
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
                    <td key={r.lev} data-band={v === null ? "calm" : bandOf(v)}>
                      {v === null ? "—" : fmtProb(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {mine ? (
        <p className={d.note}>
          A new {fmtLev(lev)} {side} liquidates on a <strong>{(mine.distance * 100).toFixed(1)}%</strong> move {side === "long" ? "down" : "up"}; {e.short} typically moves{" "}
          {symbol} ±{(e.jumpSd * 100).toFixed(1)}% in the minute after.
        </p>
      ) : null}
      {e.consensus || e.prior || e.note ? (
        <p className={d.note}>
          {e.consensus ? (
            <>
              Consensus <strong>{e.consensus}</strong>
            </>
          ) : null}
          {e.prior ? <> · Prior {e.prior}</> : null}
          {!e.consensus && !e.prior && e.note ? e.note : null}
        </p>
      ) : null}
      <div className={d.actions}>
        <Link href={e.href} className={d.cta}>
          Event page →
        </Link>
        <Link href="/alerts" className={d.ghost}>
          Alert me before it
        </Link>
        <a href={e.source.url} target="_blank" rel="noreferrer" className={d.src}>
          <SourceBadge source={e.source.name} /> ↗
        </a>
      </div>
    </article>
  );
}

function QuietCard({ symbol }: { symbol: string }) {
  return (
    <article className={`${d.card} ${d.eventCard}`}>
      <div className={d.kicker}>
        <span>Next event</span>
      </div>
      <h2 className={d.evTitle}>A quiet two weeks for {symbol}</h2>
      <p className={d.note}>
        No central bank, print, earnings call or unlock on the calendar moves {symbol} in the next 14 days, so liq odds come from ordinary volatility alone. The ticket
        still shows your liquidation price.
      </p>
      <div className={d.actions}>
        <Link href="/events" className={d.cta}>
          Full calendar →
        </Link>
      </div>
    </article>
  );
}

function CrowdCard({ deck, e, side, lev, p, now }: { deck: Deck; e: DeckEvent | null; side: Side; lev: number; p: Priced | undefined; now: number }) {
  const c = e?.crowd ?? null;
  const t = deck.touch;
  const max = c ? Math.max(...c.outcomes.map((o) => o.prob), 0.0001) : 1;
  const top = c ? Math.max(...c.outcomes.map((o) => o.prob), 0) : 0;
  return (
    <article className={`${d.card} ${d.crowdCard}`} aria-label="What the prediction markets price">
      <header className={d.cardHead}>
        <h3>What the crowd expects</h3>
        {c ? (
          <span className={d.venue}>
            <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} />
            {c.stale ? <span className={d.stale}> · last price</span> : null}
            {c.volumeUsd ? <span className={d.dim}> · {fmtUsdCompact(c.volumeUsd)}</span> : null}
          </span>
        ) : null}
      </header>
      {c ? (
        <>
          <p className={d.headline}>{c.headline}</p>
          <ul className={d.bars} aria-label={`${c.title}: priced outcomes`}>
            {c.outcomes.slice(0, t ? 3 : 4).map((o) => (
              <li key={o.label} data-top={o.prob === top ? "" : undefined}>
                <span className={d.barLabel}>{o.label}</span>
                <span className={d.barProb}>{fmtProb(o.prob)}</span>
                <span className={d.track} aria-hidden="true">
                  <span style={{ width: `${Math.max(2, (o.prob / max) * 100)}%` }} />
                </span>
              </li>
            ))}
          </ul>
          {c.others.length ? (
            <p className={d.others}>
              {c.others.map((v, i) => (
                <span key={v.source}>
                  {i ? " · " : ""}
                  <a href={v.url} target="_blank" rel="noreferrer">
                    <SourceBadge source={v.source} label={SOURCE_LABEL[v.source]} />
                  </a>{" "}
                  {v.headline}
                </span>
              ))}
            </p>
          ) : null}
        </>
      ) : !t ? (
        <p className={d.empty}>
          {e ? `No prediction market prices ${e.short} yet.` : "Nothing to price this fortnight."} Brace&apos;s odds are modeled from how {deck.symbol} moved through past
          releases; see every live question on <Link href="/predictions">Prediction markets</Link>.
        </p>
      ) : null}
      {t ? <TouchLadder symbol={deck.symbol} t={t} side={side} lev={lev} distance={p?.[side]?.distance ?? null} /> : null}
      <footer className={d.cardFoot}>
        {c ? (
          <a href={c.url} target="_blank" rel="noreferrer">
            Open on <SourceBadge source={c.source} label={SOURCE_LABEL[c.source]} /> ↗
          </a>
        ) : t ? (
          <a href={t.url} target="_blank" rel="noreferrer">
            Open on <SourceBadge source={t.source} label={SOURCE_LABEL[t.source]} /> ↗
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
  return (
    <div className={d.ladder}>
      <p className={d.ladderHead}>
        {t.title} <span className={d.dim}>
          · <SourceBadge source={t.source} label={SOURCE_LABEL[t.source]} />, chance it touches first
        </span>
      </p>
      <ul className={d.levels}>
        {t.levels.map((l) => (
          <li key={`${l.direction}${l.strike}`} data-dir={l.direction} data-near={near === l ? "" : undefined}>
            <span>
              {l.direction === "up" ? "↑" : "↓"} {px(l.strike, l.strike >= 1000 ? 0 : 2)}
            </span>
            <b>{fmtProb(l.prob)}</b>
          </li>
        ))}
      </ul>
      {liq && near ? (
        <p className={d.ladderNote}>
          Your {fmtLev(lev)} {side} liquidates near <strong>{px(liq, roughDigits(liq))}</strong>. The crowd gives {symbol}{" "}
          {near.direction === "up" ? "rising to" : "falling to"} {px(near.strike, near.strike >= 1000 ? 0 : 2)} {fmtProb(near.prob)}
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
  sel,
  onSelect,
  now,
}: {
  deck: Deck;
  events: DeckEvent[];
  priced: Map<string, Priced>;
  side: Side;
  sel: DeckEvent | null;
  onSelect: (id: string) => void;
  now: number;
}) {
  return (
    <article className={`${d.card} ${d.listCard}`} aria-label={`Events that move ${deck.symbol}`}>
      <header className={d.cardHead}>
        <h3>Next 14 days for {deck.symbol}</h3>
        <Link href="/events" className={d.headLink}>
          All events →
        </Link>
      </header>
      {events.length ? (
        <ol className={d.list}>
          {events.map((e) => {
            const o = priced.get(e.id)?.[side] ?? null;
            return (
              <li key={e.id}>
                <button type="button" className={d.row} aria-pressed={sel?.id === e.id} onClick={() => onSelect(e.id)} title={e.title}>
                  <Impact level={e.impact} />
                  <span className={d.rowMain}>
                    <span className={d.rowTitle}>{e.short}</span>
                    <span className={d.rowSub}>
                      {when(e, now)}
                      {e.crowd ? ` · ${e.crowd.headline}` : ""}
                    </span>
                  </span>
                  <span className={d.rowRel}>{e.at <= now ? "live" : relTime(e.at, now).replace(/^in /, "")}</span>
                  <span className={d.pill} data-band={o ? bandOf(o.withEvent) : "calm"} title={`Liq odds through it for the deck's ${side}`}>
                    {o ? fmtProb(o.withEvent) : "—"}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className={d.empty}>
          Nothing on the calendar moves {deck.symbol} before {dayFmt.format(now + 14 * 86_400_000)}. <Link href="/events">See every event →</Link>
        </p>
      )}
    </article>
  );
}
