/**
 * The Predictions page's lead board: World's live markets, one tab per World
 * category, each card one World event with its likeliest outcomes, what a
 * YES contract costs, how much traded, when it resolves and a way to trade
 * it. World is where Brace trades event markets, so it leads; the same
 * question's price on Jupiter or Polymarket appears on the card as a small
 * "also priced on" line, labelled with its source.
 *
 * Server-rendered. The category tabs are radio inputs and CSS (`:has`), as
 * on the lead card's leverage toggle, so the board needs no script. Without
 * a World key (CI, forks) or when World does not answer, it says so in words
 * and links to world.xyz instead of showing a number.
 */
import Link from "next/link";
import { SOURCE_LABEL, type CrowdSource } from "@/lib/crowd/types";
import { sameMeeting, type BoardCard } from "@/lib/world/board";
import { fmtDayEt, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { braceEventFor, type WorldBoardRead } from "../../_lib/worldboard";
import { SourceBadge } from "../SourceBadge";
import x from "./explorer.module.css";

/** The same question priced elsewhere, keyed by Brace crowd catalog key ("fed"). */
export type AlsoPriced = Map<string, { source: CrowdSource; headline: string; url: string; closesAt: number | null }>;

const cents = (v: number | null) => (v === null ? null : `${v < 0.1 ? Math.round(v * 1000) / 10 : Math.round(v * 100)}¢`);
const prob = (v: number) => fmtProb(v);

export function WorldBoard({ read, now, also }: { read: WorldBoardRead; now: number; also: AlsoPriced }) {
  if (read.state !== "ok" || !read.sections.length) return <BoardOff read={read} />;
  const sections = read.sections;
  const live = sections.reduce((a, s) => a + s.count, 0);
  return (
    <section className={x.wb} aria-labelledby="wb-h" data-testid="world-board">
      <header className={x.wbHead}>
        <div className={x.wbIntro}>
          <span className={x.wbKick}>
            <SourceBadge source="world" label="World" /> <span aria-hidden="true">·</span> where you trade
          </span>
          <h2 id="wb-h">World markets</h2>
          <p>
            {live} live markets on World, by World&apos;s own categories. Prices are the mid of World&apos;s book; a contract pays $1 if its outcome wins,
            settles on Solana, and you sign every buy in your own wallet.
          </p>
        </div>
        <a href="https://world.xyz" target="_blank" rel="noreferrer" className={`btn btn-sm ${x.wbAll}`}>
          All of World ↗
        </a>
      </header>

      {/* Tabs: one radio per category; CSS shows the checked one's grid. */}
      <div className={x.wbTabs} role="radiogroup" aria-label="World category">
        {sections.map((s, i) => (
          <label key={s.category} className={x.wbTab}>
            <input type="radio" name="wb-cat" value={s.category} defaultChecked={i === 0} data-cat={s.category} />
            <span>{s.label}</span>
            <span className={x.wbCount}>{s.count}</span>
          </label>
        ))}
      </div>

      {sections.map((s) => (
        <div key={s.category} className={x.wbSec} data-cat={s.category} role="group" aria-label={`World ${s.label}`}>
          <ul className={x.wbGrid}>
            {s.cards.map((c, i) => (
              <WorldCard key={c.ticker} c={c} now={now} lead={i === 0} also={alsoFor(c, also)} />
            ))}
          </ul>
          {s.count > s.cards.length ? (
            <p className={x.wbMore}>
              {s.count - s.cards.length} more {s.label.toLowerCase()} markets on{" "}
              <a href={`https://world.xyz/markets/${s.category}`} target="_blank" rel="noreferrer" className="link">
                world.xyz ↗
              </a>
            </p>
          ) : null}
        </div>
      ))}
    </section>
  );
}

/** The same question on another venue, only when it resolves with World's (the same meeting). */
function alsoFor(c: BoardCard, also: AlsoPriced) {
  const a = c.topic ? also.get(c.topic) : undefined;
  return a && sameMeeting(a.closesAt, c.closesAt) ? a : null;
}

function WorldCard({ c, now, lead, also }: { c: BoardCard; now: number; lead: boolean; also: { source: CrowdSource; headline: string; url: string } | null }) {
  const top = c.outcomes[0]?.prob ?? 0;
  const inApp = braceEventFor(c.ticker);
  const closes = c.closesAt;
  return (
    <li className={`lift ${x.wbCard}`} data-lead={lead ? "" : undefined}>
      <div className={x.wbCardTop}>
        <span className={x.wbCat}>{c.category}</span>
        {closes ? (
          <span className={x.wbWhen}>
            {closes - now < 2 * 86_400_000 ? "Resolves " : "By "}
            <time dateTime={new Date(closes).toISOString()}>{fmtDayEt(new Date(closes).toISOString())}</time>
          </span>
        ) : null}
      </div>
      <h3 className={x.wbTitle}>{c.title}</h3>
      <ul className={x.wbOuts} aria-label={`${c.title}: World's prices`}>
        {c.outcomes.map((o) => (
          <li key={o.ticker} data-top={o.prob === top ? "" : undefined}>
            <span className={x.wbLabel} title={o.label}>
              {o.label}
            </span>
            <b className="num">{prob(o.prob)}</b>
            <span className={x.wbTrack} aria-hidden="true">
              <span className="fill" style={{ width: `${Math.max(2, o.prob * 100)}%` }} />
            </span>
            {cents(o.ask) ? <span className={x.wbAsk}>buy {cents(o.ask)}</span> : null}
          </li>
        ))}
      </ul>
      {c.more ? <p className={x.wbMoreOuts}>+{c.more} more outcomes</p> : null}
      <div className={x.wbMeta}>
        {c.openInterestUsd > 0 ? <span className="num">{fmtUsdCompact(c.openInterestUsd)} open interest</span> : null}
        <span className="num">{c.volumeUsd > 0 ? `${fmtUsdCompact(c.volumeUsd)} volume` : "No trades yet"}</span>
      </div>
      {also ? (
        <a href={also.url} target="_blank" rel="noreferrer" className={x.wbAlso} title={`Odds data from ${SOURCE_LABEL[also.source]}, read only: Brace does not trade there`}>
          Also priced on <SourceBadge source={also.source} label={SOURCE_LABEL[also.source]} /> <span className="num">{also.headline}</span>
        </a>
      ) : null}
      <div className={x.wbActions}>
        {inApp ? (
          <Link href={`${inApp}#world`} className="btn btn-sm btn-primary">
            Trade on World →
          </Link>
        ) : null}
        <a href={c.url} target="_blank" rel="noreferrer" className={`btn btn-sm ${inApp ? "btn-ghost" : ""}`}>
          {inApp ? "world.xyz ↗" : "Trade on World ↗"}
        </a>
      </div>
    </li>
  );
}

function BoardOff({ read }: { read: WorldBoardRead }) {
  const why =
    read.state === "off"
      ? `${read.reason} World's markets are listed on world.xyz.`
      : read.state === "down"
        ? "World is not answering right now, so its markets are not shown here rather than shown stale."
        : "World lists nothing with a live quote right now.";
  return (
    <section className={`${x.wb} ${x.wbOff}`} aria-labelledby="wb-h" data-testid="world-board">
      <div className={x.wbIntro}>
        <span className={x.wbKick}>
          <SourceBadge source="world" label="World" /> <span aria-hidden="true">·</span> where you trade
        </span>
        <h2 id="wb-h">World markets</h2>
        <p>{why}</p>
      </div>
      <a href="https://world.xyz" target="_blank" rel="noreferrer" className="btn btn-sm">
        Open World ↗
      </a>
    </section>
  );
}
