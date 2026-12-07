/**
 * Where each release's tag sits on the chart. A tag is pinned to its own
 * release line, to the right of it unless that would run off the plot. When
 * two releases sit close (Fed and CPI a day apart on the 1h chart), the later
 * tag first tries the other side of its line, then drops the countdown and
 * shows just the event's name, and only then takes a second row. Past two rows
 * a tag hides; its line and band stay, and hovering the band names it.
 *
 * Pure and tiny, so the chart can rerun it on every pan and zoom.
 */
export interface TagIn {
  /** The release line's x in plot pixels. */
  x: number;
  /** Rendered width of the full tag ("Fed · in 1d 19h") and of the short one ("Fed"). */
  full: number;
  short: number;
}

export interface TagOut {
  /** Left edge of the tag in plot pixels. */
  left: number;
  short: boolean;
  row: number;
  hidden: boolean;
}

/** Space between a tag and its line, and between two tags in a row. */
const OFFSET = 5;
const GAP = 6;

export function placeTags(tags: TagIn[], plot: number, maxRows = 2): TagOut[] {
  const rows: [number, number][][] = Array.from({ length: maxRows }, () => []);
  const free = (row: number, a: number, b: number) => a >= 0 && b <= plot && rows[row]!.every(([x, y]) => b + GAP <= x || a >= y + GAP);
  const out: TagOut[] = tags.map(() => ({ left: 0, short: false, row: 0, hidden: true }));
  const order = tags.map((t, i) => ({ t, i })).sort((a, b) => a.t.x - b.t.x);
  for (const { t, i } of order) {
    let done = false;
    for (let row = 0; row < maxRows && !done; row++) {
      for (const short of [false, true]) {
        const w = short ? t.short : t.full;
        const right: [number, number] = [t.x + OFFSET, t.x + OFFSET + w];
        const left: [number, number] = [t.x - OFFSET - w, t.x - OFFSET];
        const sides = right[1] > plot ? [left, right] : [right, left];
        const fit = sides.find(([a, b]) => free(row, a, b));
        if (fit) {
          rows[row]!.push(fit);
          out[i] = { left: fit[0], short, row, hidden: false };
          done = true;
          break;
        }
      }
    }
  }
  return out;
}
