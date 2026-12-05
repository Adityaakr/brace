/**
 * The pure parts of Brace AI's thinking indicator (Thinking.tsx): the elapsed
 * clock's text, the scramble transition's frames and the one-line summary an
 * answer collapses to. Kept free of React so they are tested and benched in node.
 */

/** "0.4s", "9.5s", "1m 04s": tenths under a minute, whole seconds after. */
export function formatElapsed(ms: number): string {
  const t = Math.max(0, Number.isFinite(ms) ? ms : 0);
  if (t < 60_000) return `${(Math.floor(t / 100) / 10).toFixed(1)}s`;
  const s = Math.floor(t / 1000);
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

const GLYPHS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * One frame of the scramble transition: the first `progress` share of the
 * target is settled, the rest is noise of the same length (spaces stay spaces,
 * so the words keep their shape while they resolve).
 */
export function scrambleFrame(target: string, progress: number, rand: () => number = Math.random): string {
  const p = Math.min(1, Math.max(0, progress));
  if (p >= 1) return target;
  const settled = Math.floor(target.length * p);
  let out = target.slice(0, settled);
  for (let i = settled; i < target.length; i++) {
    const c = target[i]!;
    out += c === " " ? " " : GLYPHS[Math.floor(rand() * GLYPHS.length)]!;
  }
  return out;
}

/** What the indicator cycles under "Thinking" while nothing has been read yet. */
export const OPENING_PHRASES = ["Reading the request", "Working through the details", "Preparing the answer"] as const;

/** "Used 3 sources · 9.5s", "Read 2 steps · 4.1s", "Thought for 3.0s". */
export function summaryLine(sources: number, steps: number, ms: number | undefined): string {
  const time = ms !== undefined && ms > 0 ? formatElapsed(ms) : "";
  const what = sources > 0 ? `Used ${sources} source${sources === 1 ? "" : "s"}` : steps > 0 ? `Read ${steps} step${steps === 1 ? "" : "s"}` : time ? "Thought for" : "";
  if (!what) return "";
  if (!time) return what;
  return what === "Thought for" ? `${what} ${time}` : `${what} · ${time}`;
}
