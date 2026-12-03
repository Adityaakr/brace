/**
 * Public-display switches for third-party data.
 *
 *   KALSHI_PUBLIC_DISPLAY=0   hide Kalshi prices on every public page (default on).
 *                             Kalshi's Data Terms restrict public display without
 *                             written consent; this is the single switch for that call.
 *
 * Same name and semantics as brace-data's `kalshiPublicDisplay` in lib/crowd/config.ts;
 * import that one instead once it is on main. Read at render time, but prerendered
 * shells bake it in at build, so a change takes a redeploy.
 */
export type Env = Record<string, string | undefined>;

const off = (v: string | undefined) => v !== undefined && /^(0|false|no|off)$/i.test(v.trim());

/** True unless KALSHI_PUBLIC_DISPLAY is set to 0/false/no/off. */
export function kalshiPublicDisplay(env: Env = process.env): boolean {
  return !off(env.KALSHI_PUBLIC_DISPLAY);
}
