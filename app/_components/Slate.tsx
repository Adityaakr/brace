import Link from "next/link";
import type { EventExposure, SlateEvent } from "../_lib/model";
import { fmtDateNumEt, fmtDowEt, fmtEt, fmtIst, fmtMonEt, fmtProb } from "../_lib/format";
import { Countdown } from "./Countdown";
import { BandChip, OddsFigure } from "./Odds";
import s from "./Slate.module.css";

export type Phase = "upcoming" | "live" | "done";

export function phaseOf(e: SlateEvent, now: number): Phase {
  if (now >= new Date(e.windowEnd).getTime()) return "done";
  if (now >= new Date(e.windowStart).getTime()) return "live";
  return "upcoming";
}

const KIND_GLYPH: Record<SlateEvent["kind"], string> = {
  jobs: "NFP",
  fomc: "FOMC",
  "fomc-presser": "FOMC",
  cpi: "CPI",
  pce: "PCE",
  gdp: "GDP",
  earnings: "EPS",
  other: "EVT",
};

function DateBlock({ at }: { at: string }) {
  return (
    <div className={s.date} aria-hidden="true">
      <span className={s.dow}>{fmtDowEt(at)}</span>
      <span className={`num ${s.day}`}>{fmtDateNumEt(at)}</span>
      <span className={s.mon}>{fmtMonEt(at)}</span>
    </div>
  );
}

function When({ e, now }: { e: SlateEvent; now: number }) {
  const phase = phaseOf(e, now);
  return (
    <span className={s.when}>
      {phase === "live" ? (
        <span className={s.live}>
          <span className="live-dot" /> In window
        </span>
      ) : phase === "done" ? (
        <span className="faint">Released</span>
      ) : (
        <span className={s.cd}>
          <span className="sr-only">Starts in </span>
          <Countdown to={e.at} serverNow={now} className="num" />
        </span>
      )}
    </span>
  );
}

/**
 * The slate as a fixture list. With exposures (a wallet), each row shows the
 * positions the event moves and the worst liq odds among them; without (the
 * landing page, the board), it shows the event and its countdown.
 */
export function Slate({
  events,
  exposures,
  now,
  hrefFor,
}: {
  events: SlateEvent[];
  exposures?: EventExposure[];
  now: number;
  hrefFor: (e: SlateEvent) => string;
}) {
  const byEvent = new Map(exposures?.map((x) => [x.event.slug, x]));
  return (
    <ol className={s.list}>
      {events.map((e, i) => {
        const x = byEvent.get(e.slug);
        const phase = phaseOf(e, now);
        const moved = x?.odds.filter((o) => o.withEvent > 0) ?? [];
        return (
          <li key={e.slug} className={`${s.item} rise`} style={{ animationDelay: `${i * 50}ms` }} data-phase={phase}>
            <Link href={hrefFor(e)} className={s.row} aria-label={`${e.title}, ${fmtEt(e.at)}${x ? `, highest liq odds ${fmtProb(x.maxOdds)}` : ""}`}>
              <DateBlock at={e.at} />
              <div className={s.main}>
                <div className={s.titleRow}>
                  <span className={s.kind}>{KIND_GLYPH[e.kind]}</span>
                  <span className={s.title}>{e.title}</span>
                </div>
                <div className={s.meta}>
                  <span className="num">{fmtEt(e.at)}</span>
                  <span className={s.sep} aria-hidden="true">
                    ·
                  </span>
                  <span className="num">{fmtIst(e.at)}</span>
                  {e.also ? (
                    <>
                      <span className={s.sep} aria-hidden="true">
                        ·
                      </span>
                      <span>
                        {e.also.label} {fmtEt(e.also.at)}
                      </span>
                    </>
                  ) : null}
                </div>
                {x ? (
                  <div className={s.moves}>
                    {moved.length ? (
                      moved.map((o) => (
                        <span key={`${o.market}-${o.side}`} className="chip chip-mono" data-band={undefined}>
                          {o.market} <span className="faint">{o.side === "long" ? "L" : "S"}</span>
                        </span>
                      ))
                    ) : (
                      <span className="small faint">Moves none of your positions</span>
                    )}
                  </div>
                ) : null}
              </div>
              <div className={s.right}>
                <When e={e} now={now} />
                {x ? (
                  <div className={s.odds}>
                    <OddsFigure p={x.maxOdds} size="md" label="highest liq odds" />
                    <BandChip p={x.maxOdds} />
                  </div>
                ) : null}
              </div>
              <span className={s.chev} aria-hidden="true">
                ›
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

export function SlateSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <ol className={s.list} aria-busy="true" aria-label="Loading the slate">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className={s.item}>
          <div className={s.row}>
            <div className={`${s.date} ${s.skel}`} />
            <div className={s.main}>
              <span className={s.skelLine} style={{ width: "46%" }} />
              <span className={s.skelLine} style={{ width: "70%", height: 10 }} />
            </div>
            <span className={s.skelLine} style={{ width: 64 }} />
          </div>
        </li>
      ))}
    </ol>
  );
}
