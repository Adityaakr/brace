"use client";

import { useEffect, useRef, useState } from "react";
import type { TicketSeed } from "@/lib/trade/seed";
import type { Position } from "@/lib/types";
import { NeutralizeTicket } from "../../_components/trade/NeutralizeTicket";
import { useTerminal } from "./context";
import d from "./drawer.module.css";

type Loaded = { seed: TicketSeed; events: { id: string; short: string; releaseAt: number }[]; now: number };

/**
 * Neutralize without leaving the chart: Timeout, Shield, Hedge and Floor
 * priced for this position through the chosen release, armed or signed from
 * the same dialog (centred on desktop, a bottom sheet on phones). Clock,
 * outcome and odds triggers and every scheduled step are the ticket's own.
 */
export function NeutralizeDrawer({
  position,
  eventId,
  fix,
  onClose,
}: {
  position: Position;
  eventId?: string;
  /** "Fix my odds": open on Timeout at this target leverage. */
  fix?: { leverage: number };
  onClose: () => void;
}) {
  const { viewer: authority } = useTerminal();
  const [ev, setEv] = useState(eventId);
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  useEffect(() => {
    if (!authority) return;
    let alive = true;
    const q = new URLSearchParams({ authority, pos: `${position.symbol}-${position.subaccountIndex}` });
    if (ev) q.set("e", ev);
    fetch(`/api/trade/seed?${q}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as Loaded & { error?: string };
        if (!r.ok) throw new Error(j.error ?? "Could not price this position.");
        return j;
      })
      .then((j) => {
        if (!alive) return;
        setData(j);
        setErr(null);
      })
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [authority, position.symbol, position.subaccountIndex, ev]);

  return (
    <dialog ref={ref} className={d.drawer} onCancel={onClose} aria-label={`Neutralize ${position.symbol} ${position.side}`}>
      <header className={d.head}>
        <span className={d.eyebrow}>Neutralize · {position.symbol} {position.side}</span>
        <button type="button" className={d.x} onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <div className={d.body}>
        {err ? (
          <p className={d.err} role="alert">
            {err}
          </p>
        ) : !data ? (
          <div className={d.loading} aria-busy="true">
            Pricing Timeout, Shield, Hedge and Floor for {position.symbol}…
          </div>
        ) : (
          <NeutralizeTicket
            key={data.seed.event.id}
            seed={data.seed}
            serverNow={data.now}
            events={data.events}
            onEvent={setEv}
            variant="sheet"
            initialPlay={fix ? "timeout" : undefined}
            initialTarget={fix?.leverage}
          />
        )}
      </div>
    </dialog>
  );
}
