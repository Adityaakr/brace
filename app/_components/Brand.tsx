/**
 * The mark: a pair of braces around a level line, i.e. a position braced for
 * an event. Drawn in currentColor so it inherits ink in both themes.
 */
export function BraceMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8.5 3.5C6.6 3.5 6 4.4 6 6v3.2c0 1.4-.7 2.3-2.2 2.3v1c1.5 0 2.2.9 2.2 2.3V18c0 1.6.6 2.5 2.5 2.5" strokeWidth="1.9" />
      <path d="M15.5 3.5c1.9 0 2.5.9 2.5 2.5v3.2c0 1.4.7 2.3 2.2 2.3v1c-1.5 0-2.2.9-2.2 2.3V18c0 1.6-.6 2.5-2.5 2.5" strokeWidth="1.9" />
      <path d="M9.6 12h4.8" stroke="var(--accent)" strokeWidth="2.2" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="row" style={{ "--gap": "7px" } as React.CSSProperties}>
      <BraceMark />
      <span style={{ fontWeight: 620, letterSpacing: "-0.035em", fontSize: 19, fontStretch: "90%" }}>Brace</span>
    </span>
  );
}
