/**
 * Seeded Monte Carlo for the same path model as touch.ts: diffusion at
 * one-minute steps with a Brownian-bridge crossing correction between steps
 * (continuous monitoring), plus one jump drawn from a Gaussian mixture at the
 * release minute. With a Student-t model (model.tailDf, the default) each path
 * draws its own variance multiplier, exactly as lib/odds/tails integrates it.
 *
 * It is the reference oracle for the semi-analytic engine and the fallback for
 * path models without a closed form. Memory is O(chunk): paths are simulated
 * in fixed-size chunks with two reused Float64Arrays and a Uint8Array.
 */
import { varianceDraw } from "./tails";
import { logBarrier, MINUTES_PER_YEAR, tailOf, type PathModel, type Window } from "./touch";

/** mulberry32: tiny, fast, seedable 32-bit PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sampler (Box–Muller, caches the second variate). */
export function normalSampler(rand: () => number): () => number {
  let spare = NaN;
  return () => {
    if (!Number.isNaN(spare)) {
      const s = spare;
      spare = NaN;
      return s;
    }
    let u = 0;
    while (u === 0) u = rand();
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

export interface MonteCarloOptions {
  paths?: number;
  seed?: number;
  chunk?: number;
}

export interface MonteCarloResult {
  touch: number;
  finish: number;
  paths: number;
  /** Binomial standard error of `touch`. */
  stderr: number;
}

export function monteCarloTouch(
  distance: number,
  side: "long" | "short",
  model: PathModel,
  window: Window,
  opts: MonteCarloOptions = {},
): MonteCarloResult {
  const paths = opts.paths ?? 200_000;
  const chunk = Math.min(opts.chunk ?? 16_384, paths);
  const rand = mulberry32(opts.seed ?? 20261203);
  const gauss = normalSampler(rand);
  const B = logBarrier(distance, side);
  const s0 = model.annualVol / Math.sqrt(MINUTES_PER_YEAR);
  const df = tailOf(model.tailDf);
  const sign = side === "long" ? 1 : -1;
  const jump = model.jump.filter((c) => c.weight > 0 && c.sd > 0);
  const totalW = jump.reduce((a, c) => a + c.weight, 0);
  const steps = Math.round(window.minutes);
  const jumpStep = Math.round(window.releaseAt);
  const x = new Float64Array(chunk);
  const hit = new Uint8Array(chunk);
  const sd = new Float64Array(chunk);
  let touched = 0;
  let finished = 0;

  const drawJump = (): number => {
    let u = rand() * totalW;
    for (const c of jump) {
      if ((u -= c.weight) <= 0) return sign * c.mean + c.sd * gauss();
    }
    const c = jump[jump.length - 1];
    return sign * c.mean + c.sd * gauss();
  };

  for (let start = 0; start < paths; start += chunk) {
    const m = Math.min(chunk, paths - start);
    x.fill(0, 0, m);
    hit.fill(0, 0, m);
    for (let i = 0; i < m; i++) sd[i] = df ? s0 * Math.sqrt(varianceDraw(df, rand, gauss)) : s0;
    for (let t = 0; t < steps; t++) {
      const doJump = jump.length > 0 && t === jumpStep;
      for (let i = 0; i < m; i++) {
        let xi = x[i];
        if (doJump) {
          xi += drawJump();
          if (xi <= B) hit[i] = 1;
        }
        const s = sd[i];
        const mu = side === "long" ? -0.5 * s * s : 0.5 * s * s;
        const xn = xi + mu + s * gauss();
        // Paths already through the level keep moving (for the finish stat)
        // but skip the bridge test.
        if (!hit[i] && (xn <= B || rand() < Math.exp((-2 / (s * s)) * (xi - B) * (xn - B)))) hit[i] = 1;
        x[i] = xn;
      }
    }
    for (let i = 0; i < m; i++) {
      touched += hit[i];
      if (x[i] <= B) finished++;
    }
  }
  const p = touched / paths;
  return { touch: p, finish: finished / paths, paths, stderr: Math.sqrt((p * (1 - p)) / paths) };
}
