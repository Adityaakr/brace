import Link from "next/link";

export default function NotFound() {
  return (
    <div className="screen">
      <div className="box box-body" style={{ maxWidth: 640, display: "grid", gap: 12 }}>
        <span className="kicker">404</span>
        <h1 style={{ margin: 0, fontSize: 28 }}>Nothing on the slate here</h1>
        <p className="muted" style={{ margin: 0 }}>
          That page, market or event doesn&apos;t exist, or it has already left the calendar.
        </p>
        <div className="row wrap" style={{ "--gap": "8px" } as React.CSSProperties}>
          <Link href="/app" className="btn btn-primary">
            Home
          </Link>
          <Link href="/markets" className="btn">
            Markets
          </Link>
          <Link href="/events" className="btn">
            Events
          </Link>
        </div>
      </div>
    </div>
  );
}
