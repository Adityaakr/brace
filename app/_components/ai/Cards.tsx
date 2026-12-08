"use client";

import Link from "next/link";
import type { Card, EventCard, MarketCard, MovesCard, OddsCard, WorldCard } from "@/lib/ai/types";
import { BAND_LABEL, band, fmtDayEt, fmtEt, fmtLev, fmtLiqMove, fmtMove, fmtMultiple, fmtPrice, fmtProb } from "../../_lib/format";
import { BRANDS } from "../../_lib/brands";
import { SourceLogo } from "../SourceBadge";
import { Icon } from "../Icon";
import s from "./ai.module.css";

/**
 * The cards under an answer, each built from what one of its data reads
 * returned (lib/ai/agent pickCards): liq odds for a position, World's open
 * rounds, the markets an event moves, and the events and markets the answer
 * links to. Every figure carries its source or the word "Modeled".
 */

const when = (iso: string, timeKnown = true) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return timeKnown ? `${fmtDayEt(iso)}, ${fmtEt(iso)}` : fmtDayEt(iso);
};

function Odds({ p, suffix }: { p: number | null; suffix?: string }) {
  if (p === null || !Number.isFinite(p)) return <span className={s.dim}>—</span>;
  return (
    <span className={s.odds} data-band={band(p)}>
      {fmtProb(p)}
      {suffix ? <span className={s.oddsSuffix}> {suffix}</span> : null}
    </span>
  );
}

function EventLink({ c, onNav }: { c: EventCard; onNav: () => void }) {
  return (
    <Link href={c.href} prefetch={false} className={`${s.card} ${s.linkCard}`} onClick={onNav}>
      <span className={s.cardTop}>
        <span className="imp" data-imp={c.impact} aria-label={`${c.impact} impact`}>
          <i />
          <i />
          <i />
        </span>
        <span className={s.cardWhen}>{when(c.at, c.timeKnown)}</span>
      </span>
      <span className={s.cardTitle}>{c.title}</span>
      {c.crowd ? <span className={s.cardCrowd}>{c.crowd}</span> : null}
      {c.lead ? (
        <span className={s.cardMeta}>
          <b>{c.lead.symbol}</b> ±{(c.lead.move * 100).toFixed(1)}%
          {c.lead.odds20 !== null ? <Odds p={c.lead.odds20} suffix="at 20x" /> : null}
        </span>
      ) : null}
    </Link>
  );
}

function MarketLink({ c, onNav }: { c: MarketCard; onNav: () => void }) {
  // The odds are at 10x and 20x, or at the market's max when that is lower: label the leverage they are at.
  const at = (lev: number) => (c.maxLeverage && c.maxLeverage < lev ? c.maxLeverage : lev);
  return (
    <Link href={c.href} prefetch={false} className={`${s.card} ${s.linkCard}`} onClick={onNav}>
      <span className={s.cardTop}>
        <SourceLogo brand={BRANDS.phoenix} alt="" />
        <b className={s.cardSym}>{c.symbol}</b>
        <span className={s.cardWhen}>{c.name}</span>
      </span>
      <span className={s.cardTitle}>
        {c.mark !== null ? fmtPrice(c.mark) : "—"}
        {c.change24h !== null ? <span className={c.change24h >= 0 ? "up" : "down"}> {fmtMove(c.change24h, 1)}</span> : null}
      </span>
      {(c.odds10 !== null || c.odds20 !== null) && c.nextEvent ? (
        <>
          <span className={s.cardMeta}>
            {at(10) < at(20) ? (
              <span>
                {fmtLev(at(10))} <Odds p={c.odds10 ?? null} />
              </span>
            ) : null}
            <span>
              {fmtLev(at(20))}
              {at(20) < 20 ? " max" : ""} <Odds p={c.odds20} />
            </span>
          </span>
          <span className={s.cardFoot}>Modeled, worst side, through {c.nextEvent.title}</span>
        </>
      ) : null}
    </Link>
  );
}

function OddsView({ c, onNav }: { c: OddsCard; onNav: () => void }) {
  const multiple = fmtMultiple(c.withEvent, c.quiet);
  const main = c.event ? c.withEvent : c.quiet;
  return (
    <section className={`${s.card} ${s.dataCard}`} aria-label={`Liq odds, ${c.symbol} ${fmtLev(c.leverage)} ${c.side}`}>
      <header className={s.dataHead}>
        <span className={s.kicker}>
          <Icon name="odds" size={13} /> Liq odds
        </span>
        <span className={s.tag}>Modeled</span>
      </header>
      <p className={s.position}>
        <Link href={c.href} prefetch={false} onClick={onNav}>
          {c.symbol}
        </Link>{" "}
        {fmtLev(c.leverage)} {c.side}, isolated
        {c.asked !== c.leverage ? <span className={s.dim}> (asked {fmtLev(c.asked)}, capped at the market max)</span> : null}
      </p>
      <div className={s.figures}>
        <div className={s.figMain}>
          <span className={s.bigRow}>
            <span className={s.big} data-band={band(main)}>
              {fmtProb(main)}
            </span>
            <span className={s.bandWord} data-band={band(main)}>
              {BAND_LABEL[band(main)]}
            </span>
          </span>
          <span className={s.figLabel}>
            {c.event ? "through the release window" : "in a quiet 90-minute window"}
            {c.event && multiple ? `, ${multiple} a quiet day` : ""}
          </span>
        </div>
        {c.event ? (
          <div>
            <span className={s.mid}>{fmtProb(c.quiet)}</span>
            <span className={s.figLabel}>same window, quiet day</span>
          </div>
        ) : null}
        <div>
          <span className={s.mid}>{fmtLiqMove(c.side, c.distance)}</span>
          <span className={s.figLabel}>move to liquidation</span>
        </div>
      </div>
      {c.event ? (
        <Link href={c.event.href} prefetch={false} className={s.dataFoot} onClick={onNav}>
          {c.event.title} · {when(c.event.at)}
          <Icon name="arrow" size={13} />
        </Link>
      ) : null}
    </section>
  );
}

function WorldView({ c, onNav }: { c: WorldCard; onNav: () => void }) {
  return (
    <section className={`${s.card} ${s.dataCard}`} aria-label={`World ${c.asset} Up/Down rounds`}>
      <header className={s.dataHead}>
        <span className={s.kicker}>
          <SourceLogo brand={BRANDS.world} alt="" /> World · {c.asset} Up/Down
        </span>
        <span className={s.tag}>Venue</span>
      </header>
      <div className={s.tableWrap}>
        <table>
          <thead>
            <tr>
              <th>Round</th>
              <th>To beat</th>
              <th className={s.wideOnly}>Up</th>
              <th>Up / Down ask</th>
              <th>Closes, ET</th>
            </tr>
          </thead>
          <tbody>
            {c.rounds.map((r) => (
              <tr key={r.window}>
                <td>{r.window}</td>
                <td>{r.priceToBeat !== null ? fmtPrice(r.priceToBeat) : "—"}</td>
                <td className={s.wideOnly}>{r.up !== null ? fmtProb(r.up) : "—"}</td>
                <td>
                  {r.upAsk !== null ? `${Math.round(r.upAsk * 100)}¢` : "—"} / {r.downAsk !== null ? `${Math.round(r.downAsk * 100)}¢` : "—"}
                </td>
                <td>{fmtEt(r.closesAt).replace(/ ET$/, "")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Link href={c.href} prefetch={false} className={s.dataFoot} onClick={onNav}>
        Trade on World, in your own wallet
        <Icon name="arrow" size={13} />
      </Link>
    </section>
  );
}

function MovesView({ c, onNav }: { c: MovesCard; onNav: () => void }) {
  return (
    <section className={`${s.card} ${s.dataCard}`} aria-label={`Markets ${c.event.title} moves most`}>
      <header className={s.dataHead}>
        <span className={s.kicker}>
          <SourceLogo brand={BRANDS.phoenix} alt="" /> Markets it moves most
        </span>
        <span className={s.tag}>Modeled</span>
      </header>
      <div className={s.tableWrap}>
        <table>
          <thead>
            <tr>
              <th>Market</th>
              <th>Typical move</th>
              <th>10x</th>
              <th>20x</th>
              <th>Under 1%</th>
            </tr>
          </thead>
          <tbody>
            {c.rows.map((r) => (
              <tr key={r.symbol}>
                <td>
                  <Link href={r.href} prefetch={false} onClick={onNav}>
                    {r.symbol}
                  </Link>
                </td>
                <td>±{(r.move * 100).toFixed(2).replace(/\.?0+$/, "")}%</td>
                <td>
                  <Odds p={r.odds10} />
                  {r.max !== undefined && r.max < 10 ? <span className={s.atMax}> at {fmtLev(r.max)}</span> : null}
                </td>
                <td>
                  <Odds p={r.odds20} />
                  {r.max !== undefined ? <span className={s.atMax}> at {fmtLev(r.max)}</span> : null}
                </td>
                <td>{fmtLev(r.safe)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Link href={c.event.href} prefetch={false} className={s.dataFoot} onClick={onNav}>
        Isolated, worst side, through {c.event.title}
        <Icon name="arrow" size={13} />
      </Link>
    </section>
  );
}

const keyOf = (c: Card, i: number) =>
  c.kind === "event" ? `e${c.id}` : c.kind === "market" ? `m${c.symbol}` : c.kind === "odds" ? `o${c.symbol}${c.side}${c.leverage}${i}` : c.kind === "world" ? `w${c.asset}` : `v${c.event.id}`;

/** Data cards full width, then the linked events and markets two to a row. */
export function Cards({ cards, onNav }: { cards: Card[]; onNav: () => void }) {
  const data = cards.filter((c) => c.kind === "odds" || c.kind === "world" || c.kind === "moves");
  const links = cards.filter((c): c is EventCard | MarketCard => c.kind === "event" || c.kind === "market");
  return (
    <>
      {data.length ? (
        <div className={s.dataCards}>
          {data.map((c, i) =>
            c.kind === "odds" ? <OddsView key={keyOf(c, i)} c={c} onNav={onNav} /> : c.kind === "world" ? <WorldView key={keyOf(c, i)} c={c} onNav={onNav} /> : c.kind === "moves" ? <MovesView key={keyOf(c, i)} c={c} onNav={onNav} /> : null,
          )}
        </div>
      ) : null}
      {links.length ? (
        <div className={s.cards}>
          {links.map((c, i) => (c.kind === "event" ? <EventLink key={keyOf(c, i)} c={c} onNav={onNav} /> : <MarketLink key={keyOf(c, i)} c={c} onNav={onNav} />))}
        </div>
      ) : null}
    </>
  );
}
