/**
 * What a calendar row opens into: the read in one sentence, the markets it
 * moves at the chosen leverage, the crowd and forecasters, past releases
 * and real open interest riding in. Rendered on the server when a row is
 * first opened (app/events/actions.ts), so the list itself ships only the
 * scannable summary lines.
 */
import Link from "next/link";
import type { CalendarRow } from "@/lib/calendar";
import { AskBrace } from "../_components/events/AskBrace";
import { SourceBadge } from "../_components/SourceBadge";
import { CrowdOutcomes, Forecast, History, Meaning, PerpRows, Venue } from "../_components/events/parts";
import { meaning, noCrowdNote, type Lev } from "../_lib/eventinsight";
import type { HubRow } from "../_lib/eventshub";
import { fmtUsdCompact } from "../_lib/format";
import { eventHref } from "../_lib/links";
import s from "./events.module.css";

const DAY = 86_400_000;

export const about = (r: CalendarRow) => ({ kind: "event" as const, id: r.id, title: r.title, at: r.at });

export function PerpHead({ lev }: { lev: Lev }) {
  return (
    <span className={s.perpHead} aria-hidden="true">
      <span>Market</span>
      <span>Typical</span>
      <span>Liq {lev === "max" ? "max" : `${lev}x`}</span>
      <span>OI</span>
    </span>
  );
}

export function RowDetail({ h, lev, now }: { h: HubRow; lev: Lev; now: number }) {
  const r = h.row;
  return (
    <div className={s.detail}>
      <Meaning text={meaning({ crowd: h.crowd, cons: h.cons, hist: h.hist, perps: h.perps, lev })} />
      <div className={s.detailGrid}>
        <div className={s.cell}>
          <span className={s.kick}>
            Markets it moves · {h.marketsMoved} · {fmtUsdCompact(h.oiMoved)} OI
          </span>
          <PerpHead lev={lev} />
          <PerpRows perps={h.perps} lev={lev} />
        </div>
        <div className={s.cell}>
          {h.crowd ? (
            <CrowdOutcomes c={h.crowd} trend />
          ) : (
            <>
              <span className={s.kick}>Crowd</span>
              <p className={s.none}>{noCrowdNote(r, now, 14 * DAY)}</p>
            </>
          )}
          {h.cons ? <Forecast cons={h.cons} /> : r.note && h.crowd ? <p className={s.none}>{r.note}</p> : null}
        </div>
        <div className={s.cell}>
          <History h={h.hist} />
          {h.venue ? <Venue v={h.venue} now={now} /> : null}
        </div>
      </div>
      <div className={s.actions}>
        <Link href={eventHref(r)} className="btn btn-sm" prefetch={false} aria-label={`Open the event: ${r.title}`}>
          Open the event →
        </Link>
        <AskBrace about={about(r)} />
        <a href={r.source.url} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">
          <SourceBadge source={r.source.name} /> ↗
        </a>
      </div>
    </div>
  );
}
