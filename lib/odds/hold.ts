/**
 * Hold-through odds: the probability that a position's liquidation level is
 * touched at any point from now to the end of an event's window, with the
 * diffusion over the whole hold plus a jump at every release on the way.
 *
 * Seeded Monte Carlo (20,000 paths by default) with exact steps: given its
 * variance multiplier V (lib/odds/tails), each path is Brownian with drift, so
 * one Gaussian step per leg plus the Brownian-bridge crossing probability
 * exp(−2 (x₀ − B)(x₁ − B) / (σ² t)) monitors the barrier continuously with no
 * time discretisation, however long the leg. A four-day hold through two
 * releases is three legs, not 6,000 one-minute steps.
 *
 * The random draws are generated once per (seed, paths, leg) and reused by
 * every call (common random numbers). Odds are then exactly monotone in the
 * liquidation distance, so the leverage solver can bisect on them, and two
 * positions on the same screen differ only by their geometry, never by noise.
 */
import { tailOf, logBarrier, MINUTES_PER_YEAR, type JumpComponent } from "./touch";
import { mulberry32, normalSampler } from "./montecarlo";
import { varianceDraw } from "./tails";

export const HOLD_PATHS = 20_000;
export const HOLD_SEED = 20_261_205;

/** One stretch of the hold: diffusion for `minutes`, then an optional release jump. */
export interface HoldLeg {
  minutes: number;
  /** Release jump at the end of the leg, as a Gaussian mixture (empty = none). */
  jump?: JumpComponent[];
}

export interface HoldOptions {
  paths?: number;
  seed?: number;
  /** Student-t degrees of freedom (default TAIL_DF); 0 = Gaussian. */
  tailDf?: number;
}

export interface HoldResult {
  /** Probability of touching the liquidation level during the hold. */
  touch: number;
  /** Binomial standard error. */
  stderr: number;
  paths: number;
  seed: number;
  /** Total hold, minutes. */
  minutes: number;
}

interface LegDraws {
  z: Float32Array;
  u: Float32Array;
  ju: Float32Array;
  jz: Float32Array;
}
interface Draws {
  v: Float32Array;
  legs: LegDraws[];
}

const drawCache = new Map<string, Draws>();
const MAX_CACHED = 3;

function drawsFor(seed: number, paths: number, df: number, legs: number): Draws {
  const key = `${seed}|${paths}|${df}`;
  let d = drawCache.get(key);
  if (!d) {
    if (drawCache.size >= MAX_CACHED) drawCache.delete(drawCache.keys().next().value!);
    const rand = mulberry32(seed);
    const gauss = normalSampler(rand);
    const v = new Float32Array(paths);
    for (let i = 0; i < paths; i++) v[i] = df ? varianceDraw(df, rand, gauss) : 1;
    d = { v, legs: [] };
    drawCache.set(key, d);
  }
  // Legs are drawn lazily from their own streams, so adding a leg never moves earlier ones.
  for (let j = d.legs.length; j < legs; j++) {
    const rand = mulberry32((seed ^ Math.imul(j + 1, 0x9e3779b1)) >>> 0);
    const gauss = normalSampler(rand);
    const z = new Float32Array(paths);
    const u = new Float32Array(paths);
    const ju = new Float32Array(paths);
    const jz = new Float32Array(paths);
    for (let i = 0; i < paths; i++) {
      z[i] = gauss();
      u[i] = rand();
      ju[i] = rand();
      jz[i] = gauss();
    }
    d.legs.push({ z, u, ju, jz });
  }
  return d;
}

/**
 * P(touch) over a hold made of `legs`, for a position whose liquidation is a
 * fractional adverse move `distance` away. Pure up to its draw cache.
 */
export function holdThroughTouch(
  distance: number,
  side: "long" | "short",
  annualVol: number,
  legs: readonly HoldLeg[],
  opts: HoldOptions = {},
): HoldResult {
  const paths = Math.max(1, Math.floor(opts.paths ?? HOLD_PATHS));
  const seed = opts.seed ?? HOLD_SEED;
  const minutes = legs.reduce((a, l) => a + Math.max(0, l.minutes), 0);
  const out = (touch: number): HoldResult => ({ touch, stderr: Math.sqrt((touch * (1 - touch)) / paths), paths, seed, minutes });
  const B = logBarrier(distance, side);
  if (B === 0) return out(1);
  if (B === -Infinity || legs.length === 0) return out(0);
  const df = tailOf(opts.tailDf);
  const { v, legs: drawn } = drawsFor(seed, paths, df, legs.length);
  const s0 = annualVol / Math.sqrt(MINUTES_PER_YEAR);
  const sign = side === "long" ? 1 : -1;

  // Per-leg constants, outside the path loop.
  const L = legs.length;
  const t = new Float64Array(L);
  const sqrtT = new Float64Array(L);
  const jumps: { cum: number[]; mean: number[]; sd: number[] }[] = [];
  for (let j = 0; j < L; j++) {
    t[j] = Math.max(0, legs[j]!.minutes);
    sqrtT[j] = Math.sqrt(t[j]!);
    const comps = (legs[j]!.jump ?? []).filter((c) => c.weight > 0 && c.sd > 0);
    const total = comps.reduce((a, c) => a + c.weight, 0);
    let acc = 0;
    jumps.push({
      cum: comps.map((c) => (acc += c.weight / total)),
      mean: comps.map((c) => sign * c.mean),
      sd: comps.map((c) => c.sd),
    });
  }

  let touched = 0;
  for (let i = 0; i < paths; i++) {
    const s = s0 * Math.sqrt(v[i]!);
    const s2 = s * s;
    const mu = side === "long" ? -0.5 * s2 : 0.5 * s2;
    let x = 0;
    let hit = false;
    for (let j = 0; j < L && !hit; j++) {
      const lg = drawn[j]!;
      const tj = t[j]!;
      if (tj > 0) {
        const xn = x + mu * tj + s * sqrtT[j]! * lg.z[i]!;
        if (xn <= B || lg.u[i]! < Math.exp((-2 * (x - B) * (xn - B)) / (s2 * tj))) {
          hit = true;
          break;
        }
        x = xn;
      }
      const J = jumps[j]!;
      if (J.cum.length) {
        const r = lg.ju[i]!;
        let k = 0;
        while (k < J.cum.length - 1 && r > J.cum[k]!) k++;
        x += J.mean[k]! + J.sd[k]! * lg.jz[i]!;
        if (x <= B) hit = true;
      }
    }
    if (hit) touched++;
  }
  return out(touched / paths);
}

/** Drop the cached draws (tests, memory measurements). */
export function clearHoldDraws(): void {
  drawCache.clear();
}
