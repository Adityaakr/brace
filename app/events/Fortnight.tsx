/**
 * The top of /events: the next fourteen New York days as two weeks of heat,
 * with the stat cards that summarise them. Server-only and static: a day is
 * a link to the list filtered to that day (`?day=`), so picking one costs no
 * client JavaScript.
 */
import Link from "next/link";
import type { CSSProperties } from "react";
import type { DayCell } from "../_lib/eventinsight";
import { band, fmtDayEt, fmtEt, fmtProb, plural } from "../_lib/format";
import s from "./events.module.css";

export interface FortnightStats {
  /** High-impact events in the next seven days, earliest first. */
  high: { short: string }[];
  /** Events ahead in the next fourteen days. */
  events: number;
  /** The riskiest market at the chosen leverage (or its own max, when lower: `lev`) through anything in the next seven days. */
  worst: { href: string; sym: string; p: number; lev: number; title: string; at: number } | null;
  levLabel: string;
  /** Events in the next fourteen days that move the saved book (null: no book). */
  touching: number | null;
}

const LEVELS = ["Quiet", "Light", "Busy", "Heavy"] as const;
const isWeekend = (c: DayCell) => c.dow === "Sat" || c.dow === "Sun";

/** "2:00p", "8:30a": a strip tile is narrow. */
function shortTime(at: number): string {
  return fmtEt(new Date(at).toISOString()).replace(" ET", "").replace(" AM", "a").replace(" PM", "p");
}

function span(days: DayCell[]): string {
  const a = days[0]!;
  const b = days.at(-1)!;
  return `${a.month} ${a.date} – ${b.month === a.month ? "" : `${b.month} `}${b.date}`;
}

function Imp({ impact }: { impact: string }) {
  return (
    <span className="imp" data-imp={impact} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export function Fortnight({
  cells,
  stats,
  selected,
  inView,
  dayHref,
}: {
  cells: DayCell[];
  stats: FortnightStats;
  /** The day the list is filtered to, if any. */
  selected: string | null;
  /** Days with something in the list's current view (category and impact applied). */
  inView: Set<string>;
  dayHref: (day: string | null) => string;
}) {
  const weeks = [
    { name: "This week", days: cells.slice(0, 7) },
    { name: "Next week", days: cells.slice(7, 14) },
  ].filter((w) => w.days.length);
  // Weekends narrow wherever they fall; both weeks start on the same weekday, so their columns line up.
  const cols = (cells.slice(0, 7) as DayCell[]).map((c) => (isWeekend(c) ? "minmax(0, 0.6fr)" : "minmax(0, 1fr)")).join(" ");
  let busiest: DayCell | null = null;
  for (const c of cells) if (c.count && (!busiest || c.heat > busiest.heat || (c.heat === busiest.heat && c.count > busiest.count))) busiest = c;
  const { high, worst } = stats;

  return (
    <section className={`box ${s.week}`} aria-labelledby="week-h">
      <div className={s.weekHead}>
        <div className={s.weekTitle}>
          <h2 id="week-h">The next two weeks</h2>
          <p className="tiny faint">
            {cells.length ? `${span(cells)} · ` : null}New York days · pick one to list only its events
          </p>
        </div>
        <ul className={s.legend} aria-label="How loaded a day is">
          {LEVELS.map((l, i) => (
            <li key={l}>
              <i data-level={i} aria-hidden="true" />
              {l}
            </li>
          ))}
          <li>
            <Imp impact="high" />
            High impact
          </li>
        </ul>
      </div>

      <dl className={s.kpis}>
        <div className={s.kpi}>
          <dt>High impact · 7 days</dt>
          <dd className={`num ${s.kpiVal}`}>{high.length}</dd>
          <dd className={s.kpiSub}>
            {high.length ? (
              <>
                {high
                  .slice(0, 3)
                  .map((h) => h.short)
                  .join(" · ")}
                {high.length > 3 ? ` +${high.length - 3}` : ""}
              </>
            ) : (
              "None scheduled"
            )}
          </dd>
        </div>
        <div className={s.kpi}>
          <dt>Events · 14 days</dt>
          <dd className={`num ${s.kpiVal}`}>{stats.events}</dd>
          <dd className={s.kpiSub}>{busiest ? `Busiest ${busiest.dow} ${busiest.date} · ${plural(busiest.count, "event")}` : "A quiet fortnight"}</dd>
        </div>
        <div className={s.kpi} data-link={worst ? "" : undefined}>
          <dt>Riskiest at up to {stats.levLabel} · 7 days</dt>
          {worst ? (
            <>
              <dd className={`num ${s.kpiVal}`}>
                <Link href={worst.href} prefetch={false} className={s.kpiLink} aria-label={`${worst.sym} at ${worst.lev}x: ${fmtProb(worst.p)} liq odds through ${worst.title}`}>
                  <span data-band-text={band(worst.p)}>
                    {worst.sym} {fmtProb(worst.p)}
                  </span>{" "}
                  <span className={s.kpiLev}>at {worst.lev}x</span>
                </Link>
              </dd>
              <dd className={s.kpiSub}>
                {worst.title} · {fmtDayEt(new Date(worst.at).toISOString())} <span aria-hidden="true">→</span>
              </dd>
            </>
          ) : (
            <>
              <dd className={`num ${s.kpiVal}`}>—</dd>
              <dd className={s.kpiSub}>No priced event in 7 days</dd>
            </>
          )}
        </div>
        <div className={s.kpi}>
          <dt>Touching your book</dt>
          <dd className={`num ${s.kpiVal}`}>{stats.touching ?? "—"}</dd>
          <dd className={s.kpiSub}>{stats.touching === null ? "Connect a wallet to see" : "Events in 14 days that move your positions"}</dd>
        </div>
      </dl>

      <div className={s.weeks}>
        {weeks.map((w) => {
          const n = w.days.reduce((a, c) => a + c.count, 0);
          const hi = w.days.reduce((a, c) => a + c.high, 0);
          return (
            <div key={w.name} className={s.wk}>
              <div className={s.wkHead}>
                <strong>{w.name}</strong>
                <span className="num">{span(w.days)}</span>
                <span className="num faint">
                  {plural(n, "event")}
                  {hi ? ` · ${hi} high` : ""}
                </span>
              </div>
              <ol className={s.wkDays} aria-label={`${w.name}, ${span(w.days)}`} style={{ "--cols": cols } as CSSProperties}>
                {w.days.map((c) => (
                  <Day key={c.key} c={c} on={inView.has(c.key)} selected={selected === c.key} href={dayHref(selected === c.key ? null : c.key)} />
                ))}
              </ol>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Day({ c, on, selected, href }: { c: DayCell; on: boolean; selected: boolean; href: string }) {
  const more = c.count - c.top.length;
  const label = `${c.today ? "Today, " : ""}${c.dow} ${c.month} ${c.date}: ${
    c.count ? `${plural(c.count, "event")}${c.high ? `, ${c.high} high impact` : ""}, ${LEVELS[c.level].toLowerCase()}` : "quiet"
  }${selected ? ", selected" : ""}`;
  const body = (
    <>
      <span className={s.tHead}>
        <span className={s.dow}>{c.today ? "Today" : c.dow}</span>
        <span className={`num ${s.dnum}`}>{c.date}</span>
        {c.high ? (
          <span className={`num ${s.hiChip}`} title={`${c.high} high impact`}>
            <Imp impact="high" />
            {c.high}
          </span>
        ) : null}
      </span>
      <span className={s.tEvents}>
        {c.top.length ? (
          c.top.map((t) => (
            <span key={t.id} className={s.ev} data-imp={t.impact}>
              <Imp impact={t.impact} />
              <span className={`num ${s.evTime}`}>{t.timeKnown ? shortTime(t.at) : "All day"}</span>
              <span className={s.evName}>{t.short}</span>
            </span>
          ))
        ) : (
          <span className={s.quiet}>Quiet</span>
        )}
      </span>
      <span className={`num ${s.tFoot}`}>{c.count ? `${plural(c.count, "event")}${more > 0 ? ` · ${more} more` : ""}` : ""}</span>
    </>
  );
  return (
    <li data-level={c.level} data-today={c.today ? "" : undefined} data-weekend={isWeekend(c) ? "" : undefined}>
      {on ? (
        <Link href={href} aria-label={label} aria-current={selected ? "page" : undefined} prefetch={false}>
          {body}
        </Link>
      ) : (
        <span aria-label={label} data-off="">
          {body}
        </span>
      )}
    </li>
  );
}
