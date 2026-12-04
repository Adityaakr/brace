/**
 * The mark: a pair of braces around a level line, i.e. a position braced for
 * an event, set on a cyan-to-peach coin in the template's logo treatment.
 */
export function BraceMark({ size = 30 }: { size?: number }) {
  // The coin is CSS, not an SVG gradient: a gradient <defs> inside a hidden copy
  // of the header (the landing hides the app header) would blank every other copy.
  return (
    <span
      aria-hidden="true"
      style={{
        display: "inline-grid",
        placeItems: "center",
        flex: "none",
        width: size,
        height: size,
        borderRadius: "50%",
        background: "linear-gradient(135deg, #6effff 0%, #c9f4ee 58%, #ff8b73 100%)",
        boxShadow: "inset 0 0 0 1.2px rgb(255 255 255 / 0.55)",
      }}
    >
      <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 24 24" fill="none" stroke="#0e0e0e" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8.5 3.5C6.6 3.5 6 4.4 6 6v3.2c0 1.4-.7 2.3-2.2 2.3v1c1.5 0 2.2.9 2.2 2.3V18c0 1.6.6 2.5 2.5 2.5" strokeWidth="2.1" />
        <path d="M15.5 3.5c1.9 0 2.5.9 2.5 2.5v3.2c0 1.4.7 2.3 2.2 2.3v1c-1.5 0-2.2.9-2.2 2.3V18c0 1.6-.6 2.5-2.5 2.5" strokeWidth="2.1" />
        <path d="M9.6 12h4.8" strokeWidth="2.5" />
      </svg>
    </span>
  );
}

export function Wordmark({ size = 30 }: { size?: number }) {
  return (
    <span className="row" style={{ "--gap": "9px" } as React.CSSProperties}>
      <BraceMark size={size} />
      <span style={{ fontFamily: "var(--font-head)", fontWeight: 600, letterSpacing: "-0.02em", fontSize: Math.round(size * 0.9), lineHeight: 1, color: "var(--text)" }}>
        Brace
      </span>
    </span>
  );
}
