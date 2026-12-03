import type { SlateEvent } from "../_lib/model";
import { cssPct, fmtEt } from "../_lib/format";
import s from "./EventTimeline.module.css";

/** The 90-minute window as a strip: start, release, any second moment, end, and "now" when inside it. */
export function EventTimeline({ e, now }: { e: SlateEvent; now?: number }) {
  const a = new Date(e.windowStart).getTime();
  const b = new Date(e.windowEnd).getTime();
  const pos = (iso: string | number) => cssPct((new Date(iso).getTime() - a) / (b - a));
  const inside = now !== undefined && now >= a && now <= b;
  return (
    <div className={s.tl} role="img" aria-label={`Window ${fmtEt(e.windowStart)} to ${fmtEt(e.windowEnd)}, release at ${fmtEt(e.at)}`}>
      <div className={s.bar}>
        <span className={s.pre} style={{ width: pos(e.at) }} />
        <span className={s.release} style={{ left: pos(e.at) }} />
        {e.also ? <span className={s.also} style={{ left: pos(e.also.at) }} /> : null}
        {inside ? <span className={s.now} style={{ left: pos(now) }} /> : null}
      </div>
      <div className={s.labels} style={e.also ? { height: 34 } : undefined}>
        <span style={{ left: 0 }} className={s.l0}>
          {fmtEt(e.windowStart)}
        </span>
        <span style={{ left: pos(e.at) }} className={s.lr}>
          Release {fmtEt(e.at).replace(" ET", "")}
        </span>
        {e.also ? (
          <span style={{ left: pos(e.also.at) }} className={s.la}>
            {e.also.label.split(" ")[0]}
          </span>
        ) : null}
        <span style={{ right: 0 }} className={s.l1}>
          {fmtEt(e.windowEnd)}
        </span>
      </div>
    </div>
  );
}
