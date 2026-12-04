"use client";

import Link from "next/link";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="screen" role="alert">
      <div className="box box-body" style={{ maxWidth: 640, display: "grid", gap: 12 }}>
        <span className="kicker">Something broke</span>
        <h1 style={{ margin: 0, fontSize: 28 }}>We couldn&apos;t load this page</h1>
        <p className="muted" style={{ margin: 0 }}>
          Usually a data source timed out. Nothing was sent: Brace never moves funds without your signature.
          {error.digest ? <span className="num tiny faint"> Ref {error.digest}</span> : null}
        </p>
        <div className="row wrap" style={{ "--gap": "8px" } as React.CSSProperties}>
          <button type="button" className="btn btn-primary" onClick={reset}>
            Try again
          </button>
          <Link href="/app" className="btn">
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
