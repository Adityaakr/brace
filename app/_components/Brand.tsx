import { useId } from "react";
import { BRAND_NAME, MARK_ASPECT, MARK_PATH, MARK_TONE, MARK_VIEWBOX } from "../_lib/brand";

/**
 * The mark: the Brace Markets "B", two counters opening to opposite sides and
 * the four-point star where they meet (geometry and colours in
 * app/_lib/brand.ts). `size` is its height; it is a little wider than tall.
 * Lit white-to-violet on dark and ink-to-violet on light (the --mark-* tokens);
 * `mono` takes the text colour instead.
 */
export function BraceMark({ size = 24, mono = false, title }: { size?: number; mono?: boolean; title?: string }) {
  // Each copy gets its own gradient id: a shared id would resolve to the first
  // copy in the document, and when that copy is hidden (the landing hides the
  // app header) every other copy would go blank.
  const id = `bm-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      width={Math.round(size * MARK_ASPECT * 10) / 10}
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
          <linearGradient id={id} x1="1" y1="0" x2="0" y2="1">
            {/* Theme tokens (--mark-*, app/globals.css), falling back to the lit mark: white to violet on dark, ink to violet on light. */}
            {MARK_TONE.dark.stops.map(([o, c], i) => (
              <stop key={o} offset={o} style={{ stopColor: `var(--mark-${i}, ${c})` }} />
            ))}
          </linearGradient>
        </defs>
      )}
      <path d={MARK_PATH} fill={mono ? undefined : `url(#${id})`} />
    </svg>
  );
}

/**
 * Mark and name, "Brace Markets": the name in Inter Tight 600, one ink, as in
 * the printed wordmark. `size` sets the type; the mark is sized from it so
 * every lockup keeps the same proportions.
 */
export function Wordmark({ size = 24 }: { size?: number }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: Math.round(size * 0.42),
        color: "var(--text)",
      }}
    >
      <BraceMark size={Math.round(size * 0.86)} />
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
        {BRAND_NAME}
      </span>
    </span>
  );
}
