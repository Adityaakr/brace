import Link from "next/link";
import { buildDay, byDay, commitUrl, fmtDay, LATER, LIVE, NEXT, REPO, STARTED, type LiveItem, type PlannedItem } from "../../_lib/changelog";
import { Icon, type IconName } from "../Icon";
import c from "./changelog.module.css";

/** Days shown open in the Live card; older days fold into one disclosure, so
 * the Live card stands about as tall as Next and Later beside it. */
const OPEN_DAYS = 1;

/**
 * "What's live, what's next" as a dated changelog: shipped lines grouped by
 * the day they went live, each with the commit that shipped it; planned lines
 * with their target date. Static server markup (no client JS: the older days
 * fold into a <details>); the data lives in app/_lib/changelog.ts.
 *
 * No status dots: Live wears the live mark (the Brace star), Next a clock,
 * Later a calendar, and every shipped line a check.
 */
export function Changelog({ heading, className = "" }: { heading: React.ReactNode; className?: string }) {
  const days = byDay(LIVE);
  const open = days.slice(0, OPEN_DAYS);
  const folded = days.slice(OPEN_DAYS);
  const foldedCount = folded.reduce((n, d) => n + d.items.length, 0);
  const latest = days[0]?.day ?? STARTED;
  return (
    <section id="roadmap" className={`page ${className}`} aria-labelledby="road-h">
      {heading}
      <div className={c.log}>
        <div className={`${c.card} reveal`} data-state="live">
          <div className={c.top}>
            <span className={c.state} data-state="live">
              <span className="live-dot" aria-hidden="true" />
              Live
            </span>
            <span className={c.count}>
              <strong className="num">{LIVE.length}</strong> shipped in {buildDay(latest)} days, since {fmtDay(STARTED)}
            </span>
          </div>
          <ol className={c.days}>
            {open.map((d) => (
              <Day key={d.day} day={d.day} items={d.items} />
            ))}
          </ol>
          {folded.length ? (
            <details className={c.fold}>
              <summary className={c.foldSum}>
                <span>
                  <span className="num">{foldedCount}</span> more shipped, {fmtDay(folded.at(-1)!.day)} to {fmtDay(folded[0]!.day)}
                </span>
                <Icon name="chevron" size={14} className={c.foldIcon} />
              </summary>
              <ol className={c.days}>
                {folded.map((d) => (
                  <Day key={d.day} day={d.day} items={d.items} />
                ))}
              </ol>
            </details>
          ) : null}
        </div>
        <div className={c.side}>
          <Planned state="next" title="Next" icon="clock" items={NEXT} />
          <Planned state="later" title="Later" icon="calendar" items={LATER} />
        </div>
      </div>
      <p className={`${c.foot} reveal`}>
        <a href={`${REPO}/commits/main`} className={c.more} target="_blank" rel="noopener noreferrer">
          Every change, in order, on GitHub <Icon name="arrow" size={16} />
        </a>
      </p>
    </section>
  );
}

function Day({ day, items }: { day: string; items: LiveItem[] }) {
  return (
    <li className={c.day}>
      <div className={c.when}>
        <time dateTime={day} className={c.date}>
          {fmtDay(day)}
        </time>
        <span className={c.dayN}>Day {buildDay(day)}</span>
      </div>
      <ul className={c.list}>
        {items.map((it) => (
          <li key={it.commit + it.text} className={c.row}>
            <span className={c.tick} data-state="live" aria-hidden="true">
              <Icon name="check" size={14} />
            </span>
            {it.href ? (
              <Link href={it.href} className={c.text} prefetch={false}>
                {it.text}
              </Link>
            ) : (
              <span className={c.text}>{it.text}</span>
            )}
            <Commit hash={it.commit} />
          </li>
        ))}
      </ul>
    </li>
  );
}

function Commit({ hash }: { hash: string }) {
  return (
    <a className={c.commit} href={commitUrl(hash)} target="_blank" rel="noopener noreferrer" aria-label={`Commit ${hash} on GitHub`}>
      {hash}
    </a>
  );
}

function Planned({ state, title, icon, items }: { state: "next" | "later"; title: string; icon: IconName; items: PlannedItem[] }) {
  return (
    <div className={`${c.card} reveal`} data-state={state}>
      <div className={c.top}>
        <span className={c.state} data-state={state}>
          <Icon name={icon} size={13} />
          {title}
        </span>
        <span className={c.count}>{items.length === 1 ? "1 item" : `${items.length} items`}</span>
      </div>
      <ul className={c.list}>
        {items.map((it) => (
          <li key={it.text} className={c.row} data-planned="">
            <span className={c.tick} data-state={state} aria-hidden="true">
              <Icon name={icon} size={13} />
            </span>
            <span className={c.body}>
              <span className={c.text}>{it.text}</span>
              {it.note || it.commit ? (
                <span className={c.note}>
                  {it.note ? <span>{it.note}</span> : null}
                  {it.commit ? <Commit hash={it.commit} /> : null}
                </span>
              ) : null}
            </span>
            <span className={c.target}>{it.target === "after-judging" ? "After judging" : `Target ${fmtDay(it.target)}`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
