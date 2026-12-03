"use client";

import Link from "next/link";
import { AlertOptIn } from "../_components/alerts/AlertOptIn";
import { useLastBook } from "../_components/shell/SideNav";
import { shortAddr } from "../_lib/format";

/** Alerts belong to a book: use the one last opened on this device, or ask for one. */
export function AlertsForBook() {
  const book = useLastBook();
  if (!book || book === "demo") {
    return (
      <div className="card card-pad stack" style={{ "--gap": "12px", maxWidth: 640 } as React.CSSProperties}>
        <h2 className="h3">Open your book first</h2>
        <p className="small muted">
          Alerts watch one wallet&apos;s positions. Paste the wallet that owns your Phoenix account, and the alert controls appear on its page and here.
        </p>
        <div className="row wrap" style={{ "--gap": "8px" } as React.CSSProperties}>
          <Link href="/risk" className="btn btn-primary btn-sm">
            Check a wallet
          </Link>
          <Link href="/w/demo" className="btn btn-sm">
            See the demo book
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="stack" style={{ "--gap": "12px", maxWidth: 720 } as React.CSSProperties}>
      <p className="small muted">
        Alerts for <span className="num">{shortAddr(book)}</span>, the last book you opened.{" "}
        <Link href={`/w/${encodeURIComponent(book)}`} className="link">
          Open it
        </Link>
      </p>
      <AlertOptIn wallet={book} />
    </div>
  );
}
