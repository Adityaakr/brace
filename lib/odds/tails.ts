/**
 * Fat tails at the same variance: a Student-t window.
 *
 * Brace's path model is Brownian motion whose variance is scaled, per path, by
 * a random factor V with E[V] = 1. When V follows an inverse gamma law with
 * shape ν/2 and scale (ν − 2)/2, the window's log move is exactly Student-t
 * with ν degrees of freedom and the same variance as the Gaussian model, and
 * every path is still Brownian given V. Touch probabilities therefore stay
 * closed form per path: P = E_V[ P_gauss(σ √V) ].
 *
 * The expectation is a one-dimensional integral over W = 1/V ~ Gamma(ν/2,
 * scale 2/(ν − 2)). It is taken in s = ln W with Gauss–Legendre nodes, where
 * the touch probability is a smooth sigmoid in s. The nodes are built once per
 * (ν, n) and reused, so a mixed touch costs n Gaussian touches and nothing else.
 */

/** Gauss–Legendre nodes and weights on [-1, 1] (Newton on P_n, Golub-free). */
export function gaussLegendre(n: number): { x: Float64Array; w: Float64Array } {
  const x = new Float64Array(n);
  const w = new Float64Array(n);
  const m = (n + 1) >> 1;
  for (let i = 0; i < m; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let pp = 0;
    for (let it = 0; it < 100; it++) {
      let p1 = 1;
      let p2 = 0;
      for (let j = 0; j < n; j++) {
        const p3 = p2;
        p2 = p1;
        p1 = ((2 * j + 1) * z * p2 - j * p3) / (j + 1);
      }
      pp = (n * (z * p1 - p2)) / (z * z - 1);
      const z1 = z;
      z = z1 - p1 / pp;
      if (Math.abs(z - z1) < 1e-15) break;
    }
    x[i] = -z;
    x[n - 1 - i] = z;
    w[i] = w[n - 1 - i] = 2 / ((1 - z * z) * pp * pp);
  }
  return { x, w };
}

/** ln Γ(x) for x > 0 (Lanczos, g = 7). */
export function lnGamma(x: number): number {
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  const xx = x - 1;
  let a = c[0]!;
  const t = xx + 7.5;
  for (let i = 1; i < 9; i++) a += c[i]! / (xx + i);
  return 0.5 * Math.log(2 * Math.PI) + (xx + 0.5) * Math.log(t) - t + Math.log(a);
}

export interface VarianceNodes {
  /** Variance multipliers V_i (E[V] = 1). */
  v: Float64Array;
  /** Weights, summing to 1. */
  w: Float64Array;
}

const nodeCache = new Map<string, VarianceNodes>();

/**
 * Quadrature nodes for E[f(V)] under the Student-t(ν) variance mixture.
 * `n` = 14 holds the mixed touch probability within ~1% (relative) of a
 * 512-node reference across the engine's test grid (lib/odds/odds.test.ts).
 */
export function varianceNodes(df: number, n = 14): VarianceNodes {
  if (!(df > 2)) throw new Error("tail df must exceed 2 (finite variance)");
  const key = `${df}:${n}`;
  const hit = nodeCache.get(key);
  if (hit) return hit;
  const k = df / 2; // gamma shape of W = 1/V
  const scale = 2 / (df - 2); // E[V] = 1 / (scale (k - 1)) = 1
  // Support of s = ln(W/scale): density ∝ exp(k s − e^s). Cover it generously.
  const lnNorm = -lnGamma(k);
  const dens = (s: number) => Math.exp(k * s - Math.exp(s) + lnNorm);
  // Lower end: W tiny means V huge, the fat tail; e^{k s} mass below s is ~e^{k s}/k.
  const lo = Math.log(1e-12) / k;
  const hi = Math.log(Math.max(40, 4 * k));
  // Four Gauss–Legendre panels: the far tail, the shoulder where rare touches
  // live (V between ~3 and ~400), the near shoulder and the bulk. With 14 nodes
  // (3/4/4/3) the mixed touch is within 0.7% of the converged value from 20%
  // down to 2e-5 (lib/odds/odds.test.ts); a single panel needs 24.
  const mid = Math.log(k);
  const edges = [lo, mid - 6, mid - 2.5, mid, hi];
  const share = [3, 4, 4, 3];
  const per = share.map((x) => Math.max(2, Math.round((n * x) / 14)));
  const v = new Float64Array(per.reduce((a, b) => a + b, 0));
  const w = new Float64Array(v.length);
  let total = 0;
  let idx = 0;
  for (let p = 0; p < per.length; p++) {
    const gl = gaussLegendre(per[p]!);
    const a = edges[p]!;
    const b = edges[p + 1]!;
    const half = (b - a) / 2;
    const c = (a + b) / 2;
    for (let i = 0; i < gl.x.length; i++) {
      const s = c + half * gl.x[i]!;
      const wi = half * gl.w[i]! * dens(s);
      v[idx] = 1 / (Math.exp(s) * scale);
      w[idx] = wi;
      total += wi;
      idx++;
    }
  }
  for (let i = 0; i < w.length; i++) w[i]! /= total;
  const out = { v, w };
  nodeCache.set(key, out);
  return out;
}

/** E_V[f(V)] under the Student-t(ν) variance mixture. */
export function mixVariance(df: number, f: (v: number) => number, n = 14): number {
  const { v, w } = varianceNodes(df, n);
  let acc = 0;
  for (let i = 0; i < v.length; i++) acc += w[i]! * f(v[i]!);
  return acc;
}

/**
 * Draw W ~ Gamma(shape, 1) (Marsaglia–Tsang; shape < 1 via the boost).
 * Takes uniform and normal samplers so callers keep one seeded stream.
 */
export function gammaDraw(shape: number, rand: () => number, gauss: () => number): number {
  if (shape < 1) return gammaDraw(shape + 1, rand, gauss) * Math.pow(rand() || 1e-300, 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = gauss();
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u || 1e-300) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/** One draw of the variance multiplier V (E[V] = 1) for a Student-t(ν) window. */
export function varianceDraw(df: number, rand: () => number, gauss: () => number): number {
  const w = gammaDraw(df / 2, rand, gauss) * (2 / (df - 2));
  return 1 / w;
}
