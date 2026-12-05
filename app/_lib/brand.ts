/**
 * Brace Markets' name and mark, in one place. The header and footer
 * (Brand.tsx), the social cards (_og/frame.tsx) and every static icon
 * (`pnpm brand` regenerates app/icon.svg, app/favicon.ico, app/apple-icon.png
 * and public/brand/*) draw from these numbers. docs/BRAND.md explains the
 * mark, the colours and when to write the full name.
 */

/** The product's name: every title, the wordmark, meta, sign-in and notifications. */
export const BRAND_NAME = "Brace Markets";
/** The short form, for running copy once the full name is on the page ("Brace never holds a key"). */
export const BRAND_SHORT = "Brace";

/**
 * The mark on a 32-unit grid: two square brackets, the brace, around a
 * diamond, the event on the chart. A position braced for the event. The mark
 * spans 4..28 on both axes, so the bare mark uses the 24-unit viewBox and the
 * app-icon tile the full 32 (four units of margin, 12.5% a side).
 */
export const MARK_VIEWBOX = "4 4 24 24";
export const TILE_VIEWBOX = "0 0 32 32";
export const MARK = {
  /** Display weight (header, cards, docs): 3.5-unit stems. */
  brackets: "M4 4H12V7.5H7.5V24.5H12V28H4ZM28 4H20V7.5H24.5V24.5H20V28H28Z",
  diamond: "M16 9.75L22.25 16L16 22.25L9.75 16Z",
  /** Icon weight (favicons, app icons): 4-unit stems, so at 16 px every edge sits on a whole pixel. */
  bracketsIcon: "M4 4H12V8H8V24H12V28H4ZM28 4H20V8H24V24H20V28H28Z",
  diamondIcon: "M16 10L22 16L16 22L10 16Z",
} as const;

export type Stop = readonly [offset: number, color: string];

/**
 * The diamond's fill, top to bottom: the template's cyan to its coral. On a
 * light ground the same pair is deepened so it keeps 3:1 against white.
 */
export const MARK_TONE = {
  dark: { ink: "#ffffff", stops: [[0, "#40f1f0"], [0.56, "#9ff6ef"], [1, "#ff8b73"]] as readonly Stop[] },
  light: { ink: "#0e0e0e", stops: [[0, "#0a9e9d"], [1, "#e85d40"]] as readonly Stop[] },
} as const;

/** App-icon tile: the page colour, corner radius on the 32-unit grid. */
export const TILE = { fill: "#0e0e0e", radius: 7 } as const;

export interface MarkSvgOptions {
  /** Ground the mark sits on: white brackets on dark, ink brackets on light. */
  tone?: "dark" | "light";
  /** One flat colour for the whole mark instead of the accent (single-ink print, badges, masks). */
  mono?: string;
  /** Draw the rounded app-icon tile behind the mark ("square" is full-bleed, for masks that round it themselves). */
  tile?: "round" | "square";
  /** Use the icon weight. Defaults to true for tiles, false otherwise. */
  icon?: boolean;
  /** Pixel size for the width/height attributes. */
  size?: number;
  /** Gradient id, unique per document. */
  id?: string;
}

/** The mark as a standalone SVG document. Pure string building, safe on the server, in scripts and in Satori. */
export function markSvg({ tone = "dark", mono, tile, icon = tile !== undefined, size, id = "bm" }: MarkSvgOptions = {}): string {
  const t = MARK_TONE[tone];
  const ink = mono ?? (tile ? MARK_TONE.dark.ink : t.ink);
  const stops = tile ? MARK_TONE.dark.stops : t.stops;
  const fill = mono ?? `url(#${id})`;
  const defs = mono
    ? ""
    : `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient></defs>`;
  const ground = tile ? `<rect width="32" height="32"${tile === "round" ? ` rx="${TILE.radius}"` : ""} fill="${TILE.fill}"/>` : "";
  const dims = size ? ` width="${size}" height="${size}"` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${tile ? TILE_VIEWBOX : MARK_VIEWBOX}"${dims}>` +
    defs +
    ground +
    `<path d="${icon ? MARK.bracketsIcon : MARK.brackets}" fill="${ink}"/>` +
    `<path d="${icon ? MARK.diamondIcon : MARK.diamond}" fill="${fill}"/>` +
    `</svg>`
  );
}

/** A data: URI for <img> (Satori, emails that allow it). */
export function markDataUri(opts: MarkSvgOptions = {}): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(markSvg(opts))}`;
}
