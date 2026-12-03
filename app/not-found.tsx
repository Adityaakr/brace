import Link from "next/link";

export default function NotFound() {
  return (
    <div className="page section stack" style={{ "--gap": "14px", maxWidth: 640 } as React.CSSProperties}>
      <span className="eyebrow">404</span>
      <h1 className="h2">Nothing on the slate here</h1>
      <p className="muted">That page or event doesn&apos;t exist. The slate covers this week&apos;s scheduled releases.</p>
      <div className="row wrap">
        <Link href="/" className="btn btn-primary">
          Back to the slate
        </Link>
        <Link href="/w/demo" className="btn">
          Demo book
        </Link>
      </div>
    </div>
  );
}
