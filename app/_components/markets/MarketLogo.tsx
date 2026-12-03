/** A market's logo from Phoenix's CDN, or its initials on a tinted tile. */
export function MarketLogo({ symbol, uri, color, size = 22 }: { symbol: string; uri?: string; color?: string; size?: number }) {
  if (uri) {
    // eslint-disable-next-line @next/next/no-img-element -- remote SVG logos, sized and lazy; no optimisation needed.
    return <img src={uri} alt="" width={size} height={size} loading="lazy" decoding="async" style={{ borderRadius: "50%", flex: "none", background: "var(--surface-3)" }} />;
  }
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        flex: "none",
        borderRadius: "50%",
        display: "inline-grid",
        placeItems: "center",
        fontSize: size * 0.42,
        fontWeight: 650,
        color: "var(--text)",
        background: color ? `color-mix(in srgb, ${color} 30%, var(--surface-3))` : "var(--surface-3)",
      }}
    >
      {symbol.replace(/^k/, "").slice(0, 2)}
    </span>
  );
}
