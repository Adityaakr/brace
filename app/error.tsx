"use client";

import Link from "next/link";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="page section stack" style={{ "--gap": "14px", maxWidth: 640 } as React.CSSProperties} role="alert">
      <span className="eyebrow">Something broke</span>
      <h1 className="h2">We couldn&apos;t load this page</h1>
      <p className="muted">
        Usually a data source timed out. Your positions aren&apos;t affected: Brace is read-only.
        {error.digest ? <span className="num tiny faint"> Ref {error.digest}</span> : null}
      </p>
      <div className="row wrap">
        <button type="button" className="btn btn-primary" onClick={reset}>
          Try again
        </button>
        <Link href="/" className="btn">
          Home
        </Link>
      </div>
    </div>
  );
}
