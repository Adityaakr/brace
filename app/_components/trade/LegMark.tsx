import type { LegStatus } from "@/lib/trade/plans";
import type { Trigger } from "@/lib/trade/types";
import { Icon, type IconName } from "../Icon";
import s from "./ticket.module.css";

/** What fires a step: now, at a time, on an outcome, or when odds cross a line. */
const BY_TRIGGER: Record<Trigger["kind"], IconName> = { now: "bolt", clock: "clock", outcome: "target", odds: "odds" };

/**
 * A play step's mark, in place of a status dot: the trigger's icon while the
 * step waits, the live mark (the Brace star) while it runs, a check once it is
 * done, a cross if it failed. The step's label beside it carries the words.
 */
export function LegMark({ trigger, status = "armed" }: { trigger: Trigger["kind"]; status?: LegStatus }) {
  if (status === "running") {
    return (
      <span className={s.legMark} data-status={status} aria-hidden="true">
        <span className="live-dot" />
      </span>
    );
  }
  const name: IconName = status === "done" ? "check" : status === "failed" ? "close" : status === "skipped" ? "arrow" : BY_TRIGGER[trigger];
  return (
    <span className={s.legMark} data-status={status} aria-hidden="true">
      <Icon name={name} size={12} />
    </span>
  );
}
