import { DeckSkeleton } from "./DeckSkeleton";
import s from "./terminal.module.css";
import k from "./skeleton.module.css";

/** Same grid as the terminal, so nothing jumps when data arrives. */
export function TerminalSkeleton() {
  return (
    <div className={s.terminal} aria-busy="true" aria-label="Loading the trade terminal">
      <DeckSkeleton />
      <div className={`${s.panel} ${k.head}`} style={{ gridArea: "head" }} />
      <div className={`${s.panel} ${s.chartPanel} ${k.shimmer}`} />
      <div className={`${s.panel} ${s.bookPanel} ${k.shimmer}`} />
      <div className={`${s.panel} ${s.ticketPanel} ${k.shimmer}`} />
      <div className={`${s.panel} ${s.bottomPanel} ${k.shimmer}`} />
      <div className={`${s.panel} ${s.accountPanel} ${k.shimmer}`} />
    </div>
  );
}
