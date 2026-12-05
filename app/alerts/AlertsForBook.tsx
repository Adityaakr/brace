"use client";

import Link from "next/link";
import { AlertOptIn, type AlertEvent } from "../_components/alerts/AlertOptIn";
import { SignInButton } from "../_components/auth/SignInButton";
import { useLastBook } from "../_components/shell/SideNav";
import { shortAddr } from "../_lib/format";

/** Alerts belong to a book: use the one last opened on this device, or ask for one. */
export function AlertsForBook({ event = null, titles = {} }: { event?: AlertEvent | null; titles?: Record<string, string> }) {
  const book = useLastBook();
  if (!book) {
    return (
      <div className="card card-pad stack" style={{ "--gap": "12px" } as React.CSSProperties}>
        <h2 className="h3">{event ? `Sign in to get an alert before ${event.short}` : "Sign in to set alerts"}</h2>
        <p className="small muted">Alerts watch your positions: a heads-up before a release that moves them, with the liq odds it carries.</p>
        <div className="row wrap" style={{ "--gap": "8px" } as React.CSSProperties}>
          <SignInButton label="Sign in" size="sm" />
        </div>
      </div>
    );
  }
  return (
    <div className="stack" style={{ "--gap": "12px", maxWidth: 720 } as React.CSSProperties}>
      <p className="small muted">
        Alerts for <span className="num">{shortAddr(book)}</span>.{" "}
        <Link href="/portfolio" className="link">
          Portfolio
        </Link>
      </p>
      <AlertOptIn key={`${book}:${event?.id ?? ""}`} wallet={book} event={event} titles={titles} />
    </div>
  );
}
