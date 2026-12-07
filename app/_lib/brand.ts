/**
 * Brace Markets' name and mark, in one place. The header and footer
 * (Brand.tsx), the social cards (_og/frame.tsx), Brace AI's avatar and every
 * static icon (`pnpm brand` regenerates app/icon.svg, app/favicon.ico,
 * app/apple-icon.png and public/brand/*) draw from these numbers.
 * docs/BRAND.md explains the mark, the colours and when to write the full name.
 */

/** The product's name: every title, the wordmark, meta, sign-in and notifications. */
export const BRAND_NAME = "Brace Markets";
/** The short form, for running copy once the full name is on the page ("Brace never holds a key"). */
export const BRAND_SHORT = "Brace";

/**
 * The mark: a geometric "B" whose two counters open to opposite sides, the
 * top one to the left and the bottom one to the right, so the letter reads as
 * two moves braced against each other. Where the counters meet they cut a
 * four-point star: the event the position is braced for. One closed outline,
 * no holes, drawn on a grid 100 units wide and 86.2 tall.
 */
export const MARK_W = 100;
export const MARK_H = 86.2;
export const MARK_VIEWBOX = `0 0 ${MARK_W} ${MARK_H}`;
export const MARK_PATH =
  "M23.4 0L78.1 0C90 0 99 9.6 99 22.3C99 34.3 91.2 44.5 82 44.5L65.3 44.7C58.1 44.7 51.9 51.1 50.4 59.9" +
  "C48.8 51.1 42.6 44.7 34.2 44.7C24.2 44.7 18.4 51.5 18.2 61.9L18.2 68.2L74.9 68.2C78.9 68.2 81.2 65.8 81.6 62.3" +
  "C82.2 55.1 85.2 49.3 90 45.1C96 48.7 100 55.1 100 63.8C100 76.6 90 86.2 78.1 86.2L0 86.2L0 59.9" +
  "C0 48.7 9 39.9 19.8 39.9L35.8 39.9C43.3 39.9 49.3 33.5 50.4 25.4C51.4 33.5 57.4 39.9 65.3 39.9" +
  "C73.7 39.9 80.1 33.1 80.1 25.9C80.1 21.1 77.7 17.6 73.7 17.6L13 17.6Z";

/** Width over height: a lockup sized by the mark's height is this much wider. */
export const MARK_ASPECT = MARK_W / MARK_H;

export type Stop = readonly [offset: number, color: string];

/**
 * The mark's fill. On dark it is lit from the top right: white falling to the
 * brand violet in the lower-left fold, as in the rendered mark. On light it is
 * one ink, as in the printed wordmark.
 */
export const MARK_TONE = {
  dark: { ink: "#ffffff", stops: [[0, "#ffffff"], [0.5, "#ebe6ff"], [1, "#8b6cff"]] as readonly Stop[] },
  light: { ink: "#0e0e0e", stops: [[0, "#0e0e0e"], [1, "#0e0e0e"]] as readonly Stop[] },
} as const;

/** The brand violet: the mark's fold, Brace AI's accents. */
export const BRAND_VIOLET = "#8b6cff";

/** App-icon tile: the page colour, corner radius and the mark's width on the 32-unit grid. */
export const TILE = { fill: "#0e0e0e", radius: 7, markWidth: 24 } as const;
export const TILE_VIEWBOX = "0 0 32 32";

/** The gradient runs top right to bottom left (x1,y1 → x2,y2, in the mark's box). */
const GRADIENT_AXIS = 'x1="1" y1="0" x2="0" y2="1"';

export interface MarkSvgOptions {
  /** Ground the mark sits on: the lit mark on dark, ink on light. */
  tone?: "dark" | "light";
  /** One flat colour for the whole mark instead of the gradient (single-ink print, badges, masks). */
  mono?: string;
  /** Draw the rounded app-icon tile behind the mark ("square" is full-bleed, for masks that round it themselves). */
  tile?: "round" | "square";
  /** For "square" tiles: the mark's width as a share of the tile (the maskable safe zone wants less). */
  scale?: number;
  /** Pixel size: the height for the bare mark, the side for a tile. */
  size?: number;
  /** Gradient id, unique per document. */
  id?: string;
}

/** The mark as a standalone SVG document. Pure string building, safe on the server, in scripts and in Satori. */
export function markSvg({ tone = "dark", mono, tile, scale, size, id = "bm" }: MarkSvgOptions = {}): string {
  const t = tile ? MARK_TONE.dark : MARK_TONE[tone];
  const flat = mono ?? (tone === "light" && !tile ? t.ink : undefined);
  const defs = flat
    ? ""
    : `<defs><linearGradient id="${id}" ${GRADIENT_AXIS}>${t.stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient></defs>`;
  const fill = flat ?? `url(#${id})`;
  if (!tile) {
    const dims = size ? ` width="${round(size * MARK_ASPECT)}" height="${size}"` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}"${dims}>${defs}<path d="${MARK_PATH}" fill="${fill}"/></svg>`;
  }
  const w = scale ? 32 * scale : TILE.markWidth;
  const k = w / MARK_W;
  const tx = round((32 - w) / 2);
  const ty = round((32 - MARK_H * k) / 2);
  const dims = size ? ` width="${size}" height="${size}"` : "";
  const ground = `<rect width="32" height="32"${tile === "round" ? ` rx="${TILE.radius}"` : ""} fill="${TILE.fill}"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${TILE_VIEWBOX}"${dims}>` +
    defs +
    ground +
    `<path transform="translate(${tx} ${ty}) scale(${round(k, 4)})" d="${MARK_PATH}" fill="${fill}"/>` +
    `</svg>`
  );
}

function round(n: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/** A data: URI for <img> (Satori, emails that allow it). */
export function markDataUri(opts: MarkSvgOptions = {}): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(markSvg(opts))}`;
}
