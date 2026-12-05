import type { BoardEvent } from "../../_lib/catalog";
import { fmtDayEt, fmtEt, fmtUsdCompact } from "../../_lib/format";
import { Icon } from "../Icon";
import { SourceBadge } from "../SourceBadge";
import s from "./BoardCard.module.css";

/** One Kalshi event as a compact card: the priced outcomes (or the ladder around its median). */
export function BoardCard({ ev }: { ev: BoardEvent }) {
  return (
    <article className={s.card} aria-label={ev.title}>
      <header className={s.head}>
        <h3 className={s.title}>{ev.title}</h3>
        {ev.closesAt ? (
          <span className="tiny faint num">
            Closes {fmtDayEt(ev.closesAt)} · {fmtEt(ev.closesAt)}
          </span>
        ) : null}
      </header>
      {ev.kind === "ladder" && ev.median ? (
        <p className={s.median}>
          <span className="faint small">Market median</span>
          <span className="num">{ev.median}</span>
        </p>
      ) : null}
      <ul className={s.lines}>
        {ev.lines.map((l) => (
          <li key={l.label} className={s.line}>
            <span className={s.label}>{l.label}</span>
            <span className={s.bar} aria-hidden="true">
              <span className="fill" style={{ width: `${Math.max(1.5, l.p * 100)}%` }} />
            </span>
            <span className={`num ${s.p}`}>{Math.round(l.p * 100)}%</span>
          </li>
        ))}
      </ul>
      <footer className={s.foot}>
        <span className="tiny faint num">{ev.volume ? `${fmtUsdCompact(ev.volume).replace("$", "")} contracts traded` : "Thin book"}</span>
        <a href={ev.url} target="_blank" rel="noopener noreferrer" className={`tiny ${s.src}`}>
          <SourceBadge source="kalshi" /> <Icon name="external" size={12} />
        </a>
      </footer>
    </article>
  );
}
