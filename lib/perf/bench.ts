/**
 * Minimal, dependency-free micro-benchmark used by `pnpm bench`
 * (vitest runs *.bench.ts as ordinary test files with BENCH=1).
 * Reports mean, p50 and p99 per call after a warm-up, plus heap delta.
 */
export interface BenchResult {
  name: string;
  calls: number;
  meanMs: number;
  p50Ms: number;
  p99Ms: number;
  heapDeltaKb: number;
}

export function measure(name: string, fn: () => unknown, opts: { calls?: number; warmup?: number } = {}): BenchResult {
  const calls = opts.calls ?? 1000;
  const warmup = opts.warmup ?? Math.min(100, calls);
  for (let i = 0; i < warmup; i++) fn();
  const heap0 = process.memoryUsage().heapUsed;
  const samples = new Float64Array(calls);
  for (let i = 0; i < calls; i++) {
    const t0 = performance.now();
    fn();
    samples[i] = performance.now() - t0;
  }
  const heap1 = process.memoryUsage().heapUsed;
  const sorted = Float64Array.from(samples).sort();
  const mean = samples.reduce((a, b) => a + b, 0) / calls;
  return {
    name,
    calls,
    meanMs: mean,
    p50Ms: sorted[Math.floor(calls * 0.5)],
    p99Ms: sorted[Math.min(calls - 1, Math.floor(calls * 0.99))],
    heapDeltaKb: (heap1 - heap0) / 1024,
  };
}

export function report(results: BenchResult[]): string {
  const rows = results.map(
    (r) =>
      `| ${r.name} | ${r.calls} | ${r.meanMs.toFixed(4)} | ${r.p50Ms.toFixed(4)} | ${r.p99Ms.toFixed(4)} | ${r.heapDeltaKb.toFixed(0)} |`,
  );
  return ["| case | calls | mean ms | p50 ms | p99 ms | heap Δ KB |", "|---|---|---|---|---|---|", ...rows].join("\n");
}
