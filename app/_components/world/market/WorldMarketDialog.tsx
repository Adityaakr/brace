"use client";

import { useEffect, useRef, useState } from "react";
import type { Outcome } from "@/lib/world/market";
import { SourceBadge } from "../../SourceBadge";
import { WorldMarketPane } from "./WorldMarketView";
import m from "./market.module.css";

/**
 * The World market view in a dialog: centred on desktop, a full-height
 * sheet on phones. Opened from the trade page's rounds card, the event
 * page's World brackets and the hedge tickets. Esc, the close button and a
 * click on the backdrop close it; "Open page" goes to the shareable
 * /world/<market> page with the same content.
 *
 * Loaded on demand (next/dynamic) by whatever opens it, so a page that only
 * shows World's odds ships none of this. It opens on `id`; a market picked
 * inside it (another window, asset or bracket) replaces the view in place.
 */
export default function WorldMarketDialog({
  id: first,
  outcome,
  restricted,
  onClose,
}: {
  id: string;
  outcome?: Outcome;
  restricted: string | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(first);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    // The page behind does not scroll while the view is open.
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, []);

  const href = `/world/${encodeURIComponent(id)}`;
  return (
    <dialog
      ref={ref}
      className={m.dialog}
      aria-label="World market"
      data-testid="world-market-dialog"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        ref.current?.close();
      }}
      onClick={(e) => {
        // A click on the backdrop lands on the dialog element itself.
        if (e.target === ref.current) ref.current.close();
      }}
    >
      <div className={m.dialogBar}>
        <span className={m.dialogEyebrow}>
          <SourceBadge source="world" label="World" logoOnly /> World market
        </span>
        <div className={m.dialogTools}>
          <button
            type="button"
            className={`${m.iconBtn} ${m.hideNarrow}`}
            onClick={() => {
              void navigator.clipboard?.writeText(new URL(href, window.location.origin).toString());
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          <a className={m.iconBtn} href={href} data-testid="world-market-page-link">
            Open page
          </a>
          <button type="button" className={`${m.iconBtn} ${m.x}`} aria-label="Close" onClick={() => ref.current?.close()} data-testid="world-market-close">
            ×
          </button>
        </div>
      </div>
      <div className={m.dialogBody}>
        <WorldMarketPane id={id} restricted={restricted} onNavigate={setId} initialOutcome={id === first ? outcome : undefined} />
      </div>
    </dialog>
  );
}
