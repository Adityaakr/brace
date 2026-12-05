import type { Impact } from "@/lib/calendar";
import type { CrowdSource } from "@/lib/crowd/types";
import { SOURCE_LABEL } from "@/lib/crowd/types";
import { SourceBadge } from "../SourceBadge";
import x from "./explorer.module.css";

/** Three bars, filled to the event's impact (high, medium, low), the calendar's own signal. */
export function ImpactBars({ level }: { level: Impact }) {
  return (
    <span className={x.impact} data-level={level} role="img" aria-label={`${level} impact`}>
      <i />
      <i />
      <i />
    </span>
  );
}

/** The official marks of every venue pricing a question, overlapped, named for screen readers once. */
export function VenueStack({ sources }: { sources: CrowdSource[] }) {
  const uniq = [...new Set(sources)];
  return (
    <span className={x.stack} title={uniq.map((s) => SOURCE_LABEL[s]).join(", ")}>
      {uniq.map((s) => (
        <span key={s} className={x.stackMark}>
          <SourceBadge source={s} label={SOURCE_LABEL[s]} logoOnly />
        </span>
      ))}
    </span>
  );
}
