"use client";

import { useEffect, useRef } from "react";
import type { TicketSeed } from "@/lib/trade/seed";
import type { PlayKind } from "@/lib/trade/types";
import { NeutralizeTicket } from "../../_components/trade/NeutralizeTicket";
import d from "../../trade/_components/drawer.module.css";

/**
 * The full Neutralize ticket in a dialog, opened from the Hedge section on the
 * play the calculator was showing: the same seed (already priced on the
 * server), so it opens instantly, and the same simulate-then-sign, arming and
 * restore flow as the terminal's drawer and the /w/…/n/… page. The release is
 * the calculator's; switching it happens on the page.
 */
export function TicketDialog({
  seed,
  now,
  events,
  play,
  target,
  shield,
  onClose,
}: {
  seed: TicketSeed;
  now: number;
  events: { id: string; short: string; releaseAt: number }[];
  play: PlayKind;
  target?: number;
  /** Shield's amount, USD: the one the calculator priced. */
  shield?: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const current = events.filter((e) => e.id === seed.event.id);
  return (
    <dialog ref={ref} className={d.drawer} onCancel={onClose} onClose={onClose} aria-label={`Neutralize ${seed.position.symbol} ${seed.position.side}`}>
      <header className={d.head}>
        <span className={d.eyebrow}>
          Neutralize · {seed.position.symbol} {seed.position.side}
        </span>
        <button type="button" className={d.x} onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <div className={d.body}>
        <NeutralizeTicket seed={seed} serverNow={now} events={current.length ? current : events} onEvent={() => undefined} variant="sheet" initialPlay={play} initialTarget={target} initialShield={shield} />
      </div>
    </dialog>
  );
}
