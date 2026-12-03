/** The mark: a curly brace holding a level line, i.e. a position braced for an event. */
export function BraceMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--brand)" />
      <path
        d="M13 7.5c-2.2 0-3 1-3 3v2.6c0 1.5-.8 2.4-2.4 2.4v1c1.6 0 2.4.9 2.4 2.4v2.6c0 2 .8 3 3 3M19 7.5c2.2 0 3 1 3 3v2.6c0 1.5.8 2.4 2.4 2.4v1c-1.6 0-2.4.9-2.4 2.4v2.6c0 2-.8 3-3 3"
        fill="none"
        stroke="var(--on-brand)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M13.5 16h5" stroke="var(--on-brand)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="row" style={{ "--gap": "9px" } as React.CSSProperties}>
      <BraceMark />
      <span style={{ fontWeight: 700, letterSpacing: "-0.03em", fontSize: 18 }}>Brace</span>
    </span>
  );
}
