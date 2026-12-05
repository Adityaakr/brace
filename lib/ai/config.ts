/**
 * Brace AI settings, from env. Off unless BRACE_AI_ENABLED says otherwise,
 * so a deploy without the variable ships no assistant UI and its route
 * answers 404.
 *
 *   BRACE_AI_ENABLED=1          turn the assistant on (default off)
 *   ANTHROPIC_API_KEY           server-side key; never sent to the browser
 *   BRACE_AI_MODEL              model id (default claude-sonnet-5-5)
 *   BRACE_AI_EFFORT             low | medium | high (default low: chat answers)
 *   BRACE_AI_MAX_TOKENS         output cap per model call (default 2048)
 *   BRACE_AI_MAX_TOOL_ROUNDS    tool round trips per question (default 5)
 *   BRACE_AI_RATE_PER_MIN       questions per client per minute (default 6)
 *   BRACE_AI_RATE_PER_DAY       questions per client per day (default 60)
 *   BRACE_AI_DAILY_CAP          questions per server instance per day (default 3000)
 */

export type Env = Record<string, string | undefined>;
export type Effort = "low" | "medium" | "high";

export interface AiConfig {
  enabled: boolean;
  /** True when enabled and a key is present: the route can answer. */
  ready: boolean;
  model: string;
  effort: Effort;
  maxTokens: number;
  maxToolRounds: number;
  perMinute: number;
  perDay: number;
  dailyCap: number;
}

export const DEFAULT_MODEL = "claude-sonnet-5-5";

const on = (v: string | undefined) => v !== undefined && /^(1|true|yes|on)$/i.test(v.trim());

function int(v: string | undefined, def: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, Math.round(n))) : def;
}

/** Only ids that look like a Claude model id; anything else falls back to the default. */
function model(v: string | undefined): string {
  const m = v?.trim();
  return m && /^claude-[a-z0-9.-]{3,60}$/.test(m) ? m : DEFAULT_MODEL;
}

export function aiConfig(env: Env = process.env): AiConfig {
  const enabled = on(env.BRACE_AI_ENABLED);
  const effort = env.BRACE_AI_EFFORT?.trim().toLowerCase();
  return {
    enabled,
    ready: enabled && !!env.ANTHROPIC_API_KEY?.trim(),
    model: model(env.BRACE_AI_MODEL),
    effort: effort === "medium" || effort === "high" ? effort : "low",
    maxTokens: int(env.BRACE_AI_MAX_TOKENS, 2048, 256, 8192),
    maxToolRounds: int(env.BRACE_AI_MAX_TOOL_ROUNDS, 5, 1, 8),
    perMinute: int(env.BRACE_AI_RATE_PER_MIN, 6, 1, 120),
    perDay: int(env.BRACE_AI_RATE_PER_DAY, 60, 1, 5000),
    dailyCap: int(env.BRACE_AI_DAILY_CAP, 3000, 1, 1_000_000),
  };
}

/** True when the assistant UI should render (the flag alone; the route also needs the key). */
export function aiEnabled(env: Env = process.env): boolean {
  return on(env.BRACE_AI_ENABLED);
}
