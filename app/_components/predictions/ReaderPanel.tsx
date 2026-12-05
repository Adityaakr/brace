/**
 * "Why a perp trader reads this": the three reads as icon steps, then what
 * resolves next grouped by resolve time (one countdown per time, not one per
 * game), each question with its venues' marks, its category and the
 * favourite's odds as a bar. The venue note sits underneath as a footnote.
 * Server-rendered; the countdowns share the page's one clock.
 */
import { TOPIC_LABEL } from "@/lib/crowd/types";
import { fmtEt, fmtProb } from "../../_lib/format";
import type { ResolveGroup } from "../../_lib/predictions";
import { Countdown } from "../Countdown";
import { Icon, type IconName } from "../Icon";
import { VenueStack } from "./bits";
import x from "./explorer.module.css";

const STEPS: { icon: IconName; title: string; body: string }[] = [
  { icon: "odds", title: "Read the crowd", body: "A lopsided book leaves little surprise. A flat one means a big move either way." },
  { icon: "markets", title: "Check the perps it moves", body: "Each question lists the Phoenix markets with the most money on the line." },
  { icon: "risk", title: "Size before the print", body: "The ticket prices your exact leverage through the event and marks when it lands." },
];

export function ReaderPanel({ groups, now, kalshiOff }: { groups: ResolveGroup[]; now: number; kalshiOff: boolean }) {
  return (
    <aside className={`box ${x.reader}`} aria-labelledby="reader-h">
      <div className={x.readerTop}>
        <h2 id="reader-h">Why a perp trader reads this</h2>
        <p>A leveraged position does not care what the print is, only how far price jumps in the minute after. The crowd says how likely a surprise is.</p>
      </div>
      <ol className={x.steps}>
        {STEPS.map((st, i) => (
          <li key={st.title} style={{ "--i": i } as React.CSSProperties}>
            <span className={x.stepIcon} aria-hidden="true">
              <Icon name={st.icon} size={18} />
            </span>
            <span className={x.stepText}>
              <b>
                <span className={x.stepN}>{i + 1}</span>
                {st.title}
              </b>
              <span>{st.body}</span>
            </span>
          </li>
        ))}
      </ol>

      {groups.length ? (
        <section className={x.next} aria-labelledby="next-h">
          <h3 id="next-h" className={x.nextH}>
            Resolving next
          </h3>
          <div className={x.nextScroll}>
            {groups.map((g) => {
              const at = new Date(g.at).toISOString();
              return (
                <div key={g.at} className={x.group}>
                  <div className={x.groupHead}>
                    <span>
                      <b>{g.day}</b> · {fmtEt(at)}
                      {g.cards.length + g.more > 1 ? <span className={x.dim}> · {g.cards.length + g.more} questions</span> : null}
                    </span>
                    <Countdown to={at} serverNow={now} className={`num ${x.groupCd}`} />
                  </div>
                  <ul>
                    {g.cards.map((c) => (
                      <li key={c.id}>
                        <a href={`#q-${c.id}`} className={x.nextItem}>
                          <VenueStack sources={[c.lead.source, ...c.others.map((o) => o.source)]} />
                          <span className={x.nextText}>
                            <span className={x.nextTitle}>{c.title}</span>
                            <span className={x.nextMeta}>
                              {TOPIC_LABEL[c.topic]}
                              {c.favorite ? ` · ${c.favorite.label}` : ""}
                            </span>
                          </span>
                          {c.favorite ? (
                            <span className={x.nextOdds}>
                              <b className="num">{fmtProb(c.favorite.prob)}</b>
                              <span className={x.miniTrack} aria-hidden="true">
                                <span style={{ width: `${Math.max(3, c.favorite.prob * 100)}%` }} />
                              </span>
                            </span>
                          ) : null}
                        </a>
                      </li>
                    ))}
                    {g.more ? (
                      <li className={x.nextMore}>
                        <a href={`#t-${g.cards[0]!.topic}`}>
                          +{g.more} more at {fmtEt(at)} →
                        </a>
                      </li>
                    ) : null}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <p className={x.footnote}>
        Quotes are read-only mids of each venue&apos;s public book. {kalshiOff ? "Kalshi prices are hidden on this deployment. " : ""}Brace does not route orders to
        prediction markets.
      </p>
    </aside>
  );
}
