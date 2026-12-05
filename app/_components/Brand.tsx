import { useId } from "react";
import { BRAND_NAME, MARK, MARK_TONE, MARK_VIEWBOX } from "../_lib/brand";

/**
 * The mark: two square brackets around a diamond, a position braced for the
 * event on the chart (geometry and colours in app/_lib/brand.ts). The
 * brackets take the text colour, so the mark follows its surroundings; the
 * diamond carries the cyan-to-coral accent unless `mono` is set.
 */
export function BraceMark({ size = 24, mono = false, title }: { size?: number; mono?: boolean; title?: string }) {
  // Each copy gets its own gradient id: a shared id would resolve to the first
  // copy in the document, and when that copy is hidden (the landing hides the
  // app header) every other copy's diamond would go blank.
  const id = `bm-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox={MARK_VIEWBOX}
      fill="currentColor"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      style={{ flex: "none", display: "block" }}
    >
      {mono ? null : (
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            {MARK_TONE.dark.stops.map(([o, c]) => (
              <stop key={o} offset={o} stopColor={c} />
            ))}
          </linearGradient>
        </defs>
      )}
      <path d={MARK.brackets} />
      <path d={MARK.diamond} fill={mono ? undefined : `url(#${id})`} />
    </svg>
  );
}

/**
 * Mark and name, "Brace Markets": the name in Inter Tight 600, "Markets" a
 * step quieter so the short form still leads. `size` is the mark's height;
 * the type is sized from it so every lockup keeps the same proportions.
 */
export function Wordmark({ size = 24 }: { size?: number }) {
  const [first, ...rest] = BRAND_NAME.split(" ");
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: Math.round(size * 0.4),
        color: "var(--text)",
      }}
    >
      <BraceMark size={size} />
      <span
        style={{
          fontFamily: "var(--font-head)",
          fontWeight: 600,
          letterSpacing: "-0.025em",
          fontSize: Math.round(size * 0.78),
          lineHeight: 1,
          whiteSpace: "nowrap",
        }}
      >
        {first}
        <span style={{ color: "var(--text-2)", fontWeight: 500 }}> {rest.join(" ")}</span>
      </span>
    </span>
  );
}
