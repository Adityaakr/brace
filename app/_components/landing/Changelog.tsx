import Link from "next/link";
import { byDay, commitUrl, fmtDay, LATER, LIVE, NEXT, REPO, STARTED, type PlannedItem } from "../../_lib/changelog";
import { Icon } from "../Icon";
import c from "./changelog.module.css";

/**
 * "What's live, what's next" as a dated changelog: shipped lines grouped by
 * the day they went live, each with the commit that shipped it; planned lines
 * with their target date. Static server markup (no client JS); the data lives
 * in app/_lib/changelog.ts.
 */
export function Changelog({ heading, className = "" }: { heading: React.ReactNode; className?: string }) {
  const days = byDay(LIVE);
  return (
    <section id="roadmap" className={`page ${className}`} aria-labelledby="road-h">
      {heading}
      <div className={c.log}>
        <div className={`${c.card} reveal`} data-state="live">
          <div className={c.top}>
            <span className={c.state} data-state="live">
              Live
            </span>
            <span className={c.count}>
              {LIVE.length} shipped since {fmtDay(STARTED)}
            </span>
          </div>
          <ol className={c.days}>
            {days.map((d) => (
              <li key={d.day} className={c.day}>
                <time dateTime={d.day} className={c.date}>
                  {fmtDay(d.day)}
                </time>
                <ul className={c.list}>
                  {d.items.map((it) => (
                    <li key={it.commit + it.text} className={c.row}>
                      <span className={c.tick} data-state="live" aria-hidden="true">
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M2.5 6.2 5 8.6l4.5-5" />
                        </svg>
                      </span>
                      {it.href ? (
                        <Link href={it.href} className={c.text} prefetch={false}>
                          {it.text}
                        </Link>
                      ) : (
                        <span className={c.text}>{it.text}</span>
                      )}
                      <a className={c.commit} href={commitUrl(it.commit)} target="_blank" rel="noopener noreferrer" aria-label={`Commit ${it.commit} on GitHub`}>
                        {it.commit}
                      </a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
        <div className={c.side}>
          <Planned state="next" title="Next" items={NEXT} />
          <Planned state="later" title="Later" items={LATER} />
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

function Planned({ state, title, items }: { state: "next" | "later"; title: string; items: PlannedItem[] }) {
  return (
    <div className={`${c.card} reveal`} data-state={state}>
      <div className={c.top}>
        <span className={c.state} data-state={state}>
          {title}
        </span>
        <span className={c.count}>{items.length === 1 ? "1 item" : `${items.length} items`}</span>
      </div>
      <ul className={c.list}>
        {items.map((it) => (
          <li key={it.text} className={c.row} data-planned="">
            <span className={c.tick} data-state={state} aria-hidden="true" />
            <span className={c.text}>
              {it.text}
              {it.note ? (
                <span className={c.note}>
                  {" "}
                  · {it.note}
                  {it.commit ? (
                    <>
                      {" "}
                      <a className={c.commit} href={commitUrl(it.commit)} target="_blank" rel="noopener noreferrer" aria-label={`Commit ${it.commit} on GitHub`}>
                        {it.commit}
                      </a>
                    </>
                  ) : null}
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
